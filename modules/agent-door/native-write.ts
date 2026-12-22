import { tokenRevocationSql } from '../agent-access-revocation/index.ts'
import { refused } from './answers.ts'
import type { SavedApproval } from './approvals.ts'
import type { BusinessAuthority } from './credentials.ts'
import type { Principal, Runtime, ToolContext, ToolDefinition } from './types.ts'

declare module './types.ts' {
  interface Runtime {
    admission?: { businessAuthority?: BusinessAuthority; consent?: string; seq: number | null }
  }
}

// Only the original context during run can prepare a write. Null denotes an
// independent admission. Missing evidence for an immediate Business call fails closed.
const writes = new WeakMap<ToolContext, { token: BusinessAuthority; until: number } | null>()

export async function runWithBearer(rt: Runtime, principal: Principal, tool: ToolDefinition, args: Record<string, unknown>, ctx: ToolContext, saved?: SavedApproval) {
  if (tool.readOnly) return tool.run(args, ctx)
  const token = saved?.businessAuthority ?? rt.admission?.businessAuthority
  // An approved request runs until its own deadline; only an immediate call ends with its bearer.
  if (token) writes.set(ctx, { token, until: saved?.businessAuthority ? Date.parse(saved.expires_at) / 1000 : token.exp })
  else if (ctx.door === 'embedded' || principal.source === 'local') writes.set(ctx, null)
  try { return await tool.run(args, ctx) }
  finally { writes.delete(ctx) }
}

/** End the native SQL with WHERE or AND. Check meta.changes before dependent work. */
export function prepareBearerWrite(ctx: ToolContext, sql: string, ...bindings: unknown[]): D1PreparedStatement {
  const write = writes.get(ctx)
  if (write === undefined) throw refused('unauthenticated')
  if (write === null) return ctx.db.prepare(`${sql} 1`).bind(...bindings)
  const { token, until } = write
  // Match tokenRevoked's entire key, including the exact original expiry.
  return ctx.db.prepare(`${sql} (max(?, unixepoch('subsec')) < ? AND NOT EXISTS (${tokenRevocationSql}))`)
    .bind(...bindings, ctx.now() / 1000, until,
      token.issuer, token.origin, token.business, token.installation, token.tokenId, token.exp)
}
