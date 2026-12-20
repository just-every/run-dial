import type { PeopleAdapter, Person, Runtime } from './types.ts'
import { businessRunning } from './business-state.ts'
import { error, json } from './errors.ts'

export type Queue = 'approvals' | 'reviews'
const windowSize = 200

// Absent starts at the newest row. Reject ambiguous or lossy positions.
export function queueCursor(params: URLSearchParams, name: string): number | undefined | null {
  const values = params.getAll(name)
  if (!values.length) return undefined
  const value = values[0]
  return values.length === 1 && /^[1-9]\d{0,15}$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null
}

// A paired list may contain hundreds of different person refs. Resolve the
// viewer's membership and Stop once for this read only, never for a decision.
function listViewer(rt: Runtime, person: Person): Runtime {
  if (!rt.options.trust) return rt
  const people = rt.options.people
  let running: Promise<boolean> | undefined
  let member: ReturnType<NonNullable<PeopleAdapter['businessMember']>> | undefined
  const reader: PeopleAdapter = {
    ...people,
    businessRole: people.businessRole?.bind(people),
    businessStopped: async () => !await (running ??= businessRunning(people)),
    businessMember: async current => {
      if (current !== person) return null
      return member ??= people.businessMember?.(person) ?? Promise.resolve(null)
    },
  }
  return { ...rt, options: { ...rt.options, people: reader } }
}

export async function queueWindow<Row, Item>(rt: Runtime, person: Person, queue: Queue, after: number | undefined,
  project: (viewer: Runtime, row: Row) => Promise<Item | null>) {
  // Seek by stored position, even when none of this window is visible. The
  // extra row establishes that another window exists but is never projected.
  const rows = (await rt.options.db.prepare(`SELECT rowid AS position,* FROM agent_door_${queue}${after === undefined ? '' : ' WHERE rowid<?'} ORDER BY rowid DESC LIMIT ${windowSize + 1}`)
    .bind(...(after === undefined ? [] : [after])).all<Row & { position: number }>()).results
  const scanned = rows.slice(0, windowSize)
  const viewer = listViewer(rt, person)
  const visible = await Promise.all(scanned.map(row => project(viewer, row)))
  return { items: visible.filter(item => item !== null), next: rows.length > windowSize ? scanned.at(-1)?.position : undefined }
}

export async function queueResponse(request: Request, queue: Queue, read: (after?: number) => Promise<{ items: unknown[]; next?: number }>) {
  if (request.method !== 'GET') return error('method_not_allowed', 405)
  const after = queueCursor(new URL(request.url).searchParams, 'after')
  if (after === null) return error('invalid_arguments')
  const { items, next } = await read(after)
  const headers: Record<string, string> = next === undefined ? {} : { link: `</agents/api/${queue}?after=${next}>; rel="next"` }
  return json({ [queue]: items }, 200, headers)
}
