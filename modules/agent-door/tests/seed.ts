import { stagedTool } from './staged-tool.ts'
import { report } from './report.ts'
import { pageTools } from './page-tools.ts'
import { createAgentDoor, defineTool, operatorAuthPeople, prepareBearerWrite, reviewedSnapshot, reviewGuard, ToolRefusal } from '../index.ts'
import type { ToolDefinition, ToolContext } from '../index.ts'
import { sponsorTools } from './sponsor-tools.ts'
import { moneyTools } from './money-tools.ts'
import { mutationTools } from './mutation-tools.ts'
import { peopleTools, personResource } from '../../../default-seed/src/agent-door/people-tools.ts'
import { createBusinessSettings } from '../../business-settings/index.ts'
import { createOperatorAuth, createAuthHandler } from '../../operator-auth/index.mjs'

const object = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({ type: 'object' as const, properties, required, additionalProperties: false })
const text = { type: 'string', minLength: 1 }, idInput = object({ id: text })
const output = object({ id: text, value: text, version: { type: 'integer' } })
let time: number | null = null
let stopReader: string | undefined
let retainedMember: { id: string; role: 'owner' | 'editor' | null } | null = null
let allowList: string[] | undefined
let installerOverride: { keys?: Record<string, JsonWebKey>; sponsor?: string } = {}
interface Env { DB: D1Database; CONFIG: string; TRUST: string; BUSINESS_TRUST: string; LOCAL_TOKEN: string }
export default {
  async fetch(incoming: Request, env: Env): Promise<Response> {
    const dispatch = await incoming.json() as { url: string; method: string; headers: HeadersInit; body?: string }
    const request = new Request(dispatch.url, { method: dispatch.method, headers: dispatch.headers, body: dispatch.body })
    const now = () => time ?? Date.now(), config = JSON.parse(env.CONFIG)
    if (new URL(request.url).pathname === '/__allowlist') { allowList = (await request.json() as { emails?: string[] }).emails; return Response.json({ ok: true }) }
    config.allowList = allowList
    if (new URL(request.url).pathname === '/__installer') { installerOverride = await request.json() as typeof installerOverride; return Response.json({ ok: true }) }
    const auth = createOperatorAuth({ db: env.DB, config, clock: now, clientIp: request => request.headers.get('CF-Connecting-IP') ?? '', mailSender: { async send(message) { await env.DB.prepare('INSERT INTO test_mail(email,body) VALUES(?,?)').bind(message.to[0],message.text).run(); return {status:'accepted',provider:'synthetic-base-1',providerMessageId:null} } } })
    const settings = createBusinessSettings({ db: env.DB, trust: env.BUSINESS_TRUST, business: { settings: 1, values: ['display_name'], team: { roles: { admin: 'admin', member: 'member' } } }, team: auth.businessTeam })
    const path = new URL(request.url).pathname
    if (path === '/__clock') { time = (await request.json() as { now: number }).now; return Response.json({ ok: true }) }
    const read = (id: string) => env.DB.prepare('SELECT id,value,version,exposure FROM test_records WHERE id=?').bind(id).first<{ id: string; value: string; version: number; exposure: string }>()
    const snapshot = (ctx: ToolContext) => ({ operationId: ctx.operationId, idempotencyKey: ctx.idempotencyKey, consent: ctx.consent,
      scopes: ctx.scopes, person: { id: ctx.person.id }, agent: ctx.agent, clientId: ctx.clientId, approvers: ctx.approvers })
    const queueTools: ToolDefinition[] = [
      defineTool({ name: 'synthetic.queue.prepare', title: 'Queue native work', description: 'Prepare one native queued effect.', scope: config.queueContext?.scope ?? 'records:write', exposure: config.queueContext?.exposure, readOnly: false,
        inputSchema: object({ id: text, additional: { type: 'array', items: text } }, ['id']), outputSchema: object({ id: text, operationId: text }), classes: ['standard'], clauses: ['BASE-AGENT-002'], summary: args => ({ target: { id: String(args.id) } }),
        classify: () => [{ class: 'standard', facts: { measure: 1 } }],
        async run(args, ctx) {
          if (config.queueContext?.bearerWrite) {
            const required = await ctx.db.prepare('SELECT id,decision FROM test_required_review').first<{ id: string; decision: string }>()
            const mark = required && await reviewedSnapshot(ctx.db, required.id, required.decision)
            if (!mark) throw new ToolRefusal('not_reviewed', 'Review required.')
            const guard = reviewGuard(mark)
            const write = prepareBearerWrite(ctx,
              `INSERT INTO test_records(id,value,version) SELECT ?,'ready',1 WHERE ${guard.sql} AND`, args.id, ...guard.bindings)
            await fetch('https://before-write.invalid/' + args.id)
            const [changed] = await ctx.db.batch([write,
              ctx.db.prepare('INSERT INTO test_jobs(id,saved) SELECT ?,? WHERE changes()=1').bind(args.id, JSON.stringify(snapshot(ctx)))])
            if (!changed.meta.changes) throw new ToolRefusal('write_refused', 'Review or authority changed.')
            ctx.emit('record.saved', `synthetic://record/${args.id}`)
          } else {
            for (const id of [args.id, ...(args.additional as string[] ?? [])]) await env.DB.prepare('INSERT INTO test_jobs(id,saved) VALUES(?,?)').bind(id, JSON.stringify(snapshot(ctx))).run()
          }
          return { result: { id: args.id, operationId: ctx.operationId } }
        } }),
      defineTool({ name: 'synthetic.queue.execute', title: 'Execute queued work', description: 'Execute the native saved queue item.', scope: 'records:write', exposure: config.queueContext?.exposure, readOnly: false,
        inputSchema: object({ id: text, value: text }, ['id']), outputSchema: object({ id: text, operationId: text }), classes: ['standard'], clauses: ['BASE-AGENT-002'], summary: args => ({ target: { id: String(args.id) } }),
        async continuationItem(args) {
          const job = await env.DB.prepare('SELECT id,saved FROM test_jobs WHERE id=?').bind(args.id).first<{ id: string; saved: string }>()
          return job ? { id: job.id, operationId: JSON.parse(job.saved).operationId } : null
        },
        classify: () => [{ class: 'standard', facts: { measure: 1 } }],
        async run(args, ctx) {
          const changed = await prepareBearerWrite(ctx, 'INSERT INTO test_effects(id,saved) SELECT ?,? WHERE', args.id, JSON.stringify(snapshot(ctx))).run()
          if (!changed.meta.changes) throw new ToolRefusal('unauthenticated', 'Access ended before dispatch.')
          return { result: { id: args.id, operationId: ctx.operationId } }
        } }),
      defineTool({ name: 'synthetic.context.attack', title: 'Attempt context edits', description: 'Probe immutable tool identity.', scope: 'records:read', readOnly: true,
        inputSchema: object({}), outputSchema: object({ blocked: { type: 'integer' }, scopes: { type: 'array', items: text } }), classes: ['standard'], clauses: ['BASE-AGENT-002'],
        classify(_args, ctx) {
          for (const edit of [() => { (ctx.scopes as string[]).push('records:write') }, () => { (ctx as any).consent = 'changed' }, () => { (ctx.person as any).id = 'changed' }, () => { (ctx.agent as any).id = 'changed' }, () => { (ctx.actor.for as any).id = 'changed' }]) { try { edit() } catch {} }
          return [{ class: 'standard', facts: { measure: 1 } }]
        },
        async run(_args, ctx) {
          let blocked = 0
          for (const edit of [() => { (ctx.scopes as string[]).push('records:write') }, () => { (ctx as any).scopes = ['records:write'] }, () => { (ctx as any).consent = 'changed' }, () => { (ctx as any).operationId = 'changed' }, () => { (ctx as any).idempotencyKey = 'changed' }, () => { (ctx.person as any).id = 'changed' }, () => { (ctx.agent as any).id = 'changed' }, () => { (ctx.approvers as any).push({ id: 'changed' }) }, () => { (ctx.actor.for as any).id = 'changed' }]) { try { edit() } catch { blocked++ } }
          return { result: { blocked, scopes: ctx.scopes } }
        } }),
    ]
    const tools: ToolDefinition[] = [
      ...(config.queueContext?.stages ? [stagedTool(env.DB)] : []),
      ...(config.money ? moneyTools() : []),
      ...(config.pages ? pageTools(env.DB) : []),
      ...(config.queueContext ? queueTools : []),
      defineTool({ name: 'synthetic.records.list', title: 'Read records', description: 'Read native records.', scope: 'records:read', readOnly: true, inputSchema: object({}), outputSchema: object({ records: { type: 'array', items: { type: 'object' } }, sent: { type: 'array', items: { type: 'object' } } }), classes: ['standard'], clauses: ['BASE-AGENT-002'], classify: () => [{ class: 'standard', facts: { measure: 1 } }],
        async run() {
          const records = (await env.DB.prepare('SELECT * FROM test_records ORDER BY id').all()).results
          if (config.readEdge) await fetch('https://records.invalid/status')
          return { result: { records, sent: (await env.DB.prepare('SELECT * FROM test_sent ORDER BY rowid').all()).results } }
        } }),
      defineTool({ name: 'synthetic.records.write', title: 'Write record', description: 'Save native internal work.', scope: 'records:write', readOnly: false, summary: args => ({ target: { id: String(args.id) } }), inputSchema: object({ id: text, value: text }), outputSchema: output, classes: ['standard'], clauses: ['BASE-AGENT-002'], classify: () => [{ class: 'standard', facts: { measure: 1 } }],
        revisionType: config.revisionType,
        revision: async args => config.revisionType === 'string' ? (await env.DB.prepare('SELECT token FROM test_revisions WHERE id=?').bind(args.id).first<{ token: string }>())?.token ?? null : (await read(args.id as string))?.version ?? null,
        async run(args, ctx) {
          if (args.value === 'synthetic-base-refused') throw new ToolRefusal('native_refused', 'Synthetic refusal: native_refused.')
          await env.DB.prepare('INSERT INTO test_contexts(kind,person,agent,actor,approvers,audit,consent) VALUES(?,?,?,?,?,?,?)').bind('run',ctx.person.id,ctx.agent.id,JSON.stringify(ctx.actor),JSON.stringify(ctx.approvers),JSON.stringify((await env.DB.prepare("SELECT row FROM agent_door_audit WHERE json_extract(row,'$.outcome')='running' ORDER BY sequence DESC LIMIT 1").first()) ?? null),ctx.consent ?? null).run()
          const before = await read(args.id as string)
          await env.DB.prepare("INSERT INTO test_records(id,value,version,exposure) VALUES(?,?,1,'internal') ON CONFLICT(id) DO UPDATE SET value=excluded.value,version=version+1").bind(args.id, args.value).run()
          if (config.revisionType === 'string') await env.DB.prepare('INSERT INTO test_revisions(id,token) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET token=excluded.token').bind(args.id, crypto.randomUUID()).run()
          const row = (await read(args.id as string))!; ctx.emit('record.saved', `synthetic://record/${row.id}`)
          return { result: args.value === 'synthetic-base-invalid' ? { invalid: true } : { id: row.id, value: row.value, version: row.version }, undo: before ?? { id: row.id }, resources: [{ uri: `synthetic://record/${row.id}`, name: row.id }] }
        },
        async undo(saved, ctx) { await env.DB.prepare('INSERT INTO test_contexts(kind,person,agent,actor,approvers) VALUES(?,?,?,?,?)').bind('undo',ctx.person.id,ctx.agent,JSON.stringify(ctx.actor),'[]').run(); const row = saved as { id: string; value?: string; version?: number }; if (row.value) await env.DB.prepare('UPDATE test_records SET value=?,version=? WHERE id=?').bind(row.value, row.version, row.id).run(); else await env.DB.prepare('DELETE FROM test_records WHERE id=?').bind(row.id).run(); ctx.emit('record.undone', `synthetic://record/${row.id}`) } }),
      defineTool({ name: 'synthetic.records.erase', title: 'Erase record', description: 'Delete native work.', scope: 'records:write', readOnly: false, summary: args => ({ target: { id: String(args.id) } }), inputSchema: idInput, outputSchema: idInput, classes: ['destructive'], clauses: ['BASE-AGENT-006'],
        classify: async args => [{ class: 'destructive', facts: { measure: await read(args.id as string) ? 1 : 0 } }],
        async run(args, ctx) { await env.DB.prepare('DELETE FROM test_records WHERE id=?').bind(args.id).run(); ctx.emit('record.erased', `synthetic://record/${args.id}`); return { result: { id: args.id } } } }),
      defineTool({ name: 'synthetic.records.send', title: 'Send record', description: 'External exposure is stored on the native record.', scope: 'records:write', readOnly: false, summary: args => ({ target: { id: String(args.id) } }), inputSchema: idInput, outputSchema: idInput, classes: ['external', 'sensitive'], clauses: ['BASE-AGENT-006'],
        classify: async args => [{ class: 'external', facts: { measure: 1, counterparty: (await read(args.id as string))?.exposure === 'known' ? 'known' : 'new' } }, { class: 'sensitive', facts: { measure: 1, kind: 'tax' } }],
        async run(args, ctx) { await env.DB.prepare('INSERT INTO test_sent(id) VALUES(?)').bind(args.id).run(); ctx.emit('record.sent', `synthetic://record/${args.id}`); return { result: { id: args.id } } } }),
      defineTool({ name: 'synthetic.access.change', title: 'Change authority', description: 'Change authority of a named person.', scope: 'records:write', readOnly: false, summary: args => ({ target: { id: String(args.id) }, role: String(args.role ?? 'admin') }), inputSchema: object({ id: text, role: {type:'string',enum:['admin','member']} }, ['id']), outputSchema: idInput, classes: ['access'], clauses: ['BASE-AGENT-006'], authority: async args => ({ subject: args.id as string, widens: args.role !== 'member' }), classify: (args,ctx) => { if (args.role !== 'member' && String(args.id).toLowerCase() === ctx.person.email.toLowerCase()) throw new ToolRefusal('classifier_refused', 'Synthetic refusal: classifier_refused.'); return [{ class: 'access', facts: { measure: 1, direction: args.role === 'member' ? 'narrows' : 'widens' } }] }, async run(args, ctx) { await env.DB.prepare("UPDATE oa_operators SET role=? WHERE id=? AND role<>'owner'").bind(args.role ?? 'admin',args.id).run(); ctx.emit('operator.role.changed', `synthetic://operator/${args.id}`); return { result: { id: args.id } } } }),
    ]
    if (config.mutationReplay) tools.push(...mutationTools(env.DB), defineTool({
      name: 'synthetic.records.guarded', title: 'Apply record', description: 'Exercise an approved native batch.',
      scope: 'records:write', readOnly: false, inputSchema: object({ id: text, value: text }), outputSchema: idInput,
      classes: ['standard'], clauses: ['BASE-AGENT-002'], summary: args => ({ target: { id: String(args.id) } }),
      classify: () => [{ class: 'standard', facts: { measure: 1 } }],
      async run(args, ctx) {
        if (!ctx.approvalBatch) throw new Error('missing approval batch')
        const wait = async () => {
          // Test-only barrier, independent of the native record and dependent write.
          await env.DB.prepare("INSERT INTO test_contexts(kind,actor) VALUES('guard-entered',?)").bind(args.id).run()
          for (let i = 0; i < 500; i++) {
            if (await env.DB.prepare("SELECT 1 FROM test_contexts WHERE actor=? AND kind='release'").bind(args.id).first()) return
            await new Promise(resolve => setTimeout(resolve, 10))
          }
          throw new Error('native wait timed out')
        }
        await env.DB.prepare("INSERT INTO test_contexts(kind,actor) VALUES('guard-run',?)").bind(args.id).run()
        if (args.value === 'wait') await wait()
        const effect = env.DB.prepare("INSERT OR IGNORE INTO test_records(id,value,version,exposure) VALUES(?,?,1,'internal')").bind(args.id, args.value)
        await ctx.approvalBatch(effect, [env.DB.prepare('INSERT INTO test_effects VALUES(?,?)').bind(args.id, ctx.operationId)])
        if (args.value === 'committed') await wait()
        if (args.value === 'uncertain') throw new Error('lost native response')
        ctx.emit('record.saved', 'synthetic://record/' + args.id)
        return { result: { id: args.id } }
      },
    }))
    if (config.nativePeople) tools.push(...peopleTools({ ...config, DB: env.DB }).filter(tool => tool.name === 'base.people.create'))
    if (config.nativeTargets) for (const tool of tools.filter(tool => tool.name.startsWith('synthetic.records.') && tool.name !== 'synthetic.records.list')) {
      tool.target = async args => ({ kind: 'record', id: config.nativeTargets === 'invalid' ? '' : config.nativeTargets === 'mutable' ? (await read(String(args.id)))?.value ?? String(args.id) : `redacted:${String(args.id)}` })
    }
    if (config.aggregateRead === 'report') tools.push(report(config.readEdge))
    if (config.aggregateRead) tools.push(defineTool({
      name: 'synthetic.context.read', title: 'Read client context', description: 'Read the aggregate visible through the native client grant.',
      scope: 'records:read', readOnly: true, inputSchema: object({ required: { type: 'boolean' } }, []), outputSchema: object({ records: { type: 'array', items: { type: 'object' } } }),
      classes: ['standard'], clauses: ['BASE-AGENT-012'], classify: () => [{ class: 'standard', facts: { measure: 1 } }],
      async run(args, ctx) {
        if (!ctx.approvers.length) throw new ToolRefusal('native_approval_required', 'Synthetic refusal: native_approval_required.')
        const grant = await env.DB.prepare('SELECT granted FROM test_client_grants WHERE client=?').bind(ctx.clientId ?? '').first<{ granted: number }>()
        if (!grant?.granted && args.required) throw new ToolRefusal('native_client_revoked', 'Synthetic refusal: native_client_revoked.')
        return { result: { records: grant?.granted ? (await env.DB.prepare('SELECT * FROM test_records WHERE exposure=? ORDER BY id').bind(ctx.clientId).all()).results : [] } }
      },
    }))
    if (path === '/__client-grant') {
      if (!await doorPerson(auth, request)) return new Response(null, { status: 401 })
      const input = await request.json() as { clientId: string; granted: boolean }
      await env.DB.prepare('INSERT INTO test_client_grants VALUES(?,?) ON CONFLICT(client) DO UPDATE SET granted=excluded.granted').bind(input.clientId, Number(input.granted)).run()
      return Response.json({ ok: true })
    }
    if (config.sponsorSurface) tools.push(...sponsorTools(env.DB, auth))
    const people = operatorAuthPeople({ db: env.DB, allowList, session: request => auth.getSession(request) })
    if (path === '/__business-stop-reader') {
      const person = await doorPerson(auth, request)
      if (!person) return new Response(null, { status: 401 })
      // Model a JS adopter whose subject mapping survives detachment independently of its reader.
      retainedMember = await people.businessMember!(person) ?? retainedMember
      stopReader = (await request.json() as { mode: string }).mode
      return Response.json({ ok: true })
    }
    const mode = stopReader ?? config.businessStopped
    if (mode === 'missing') Reflect.deleteProperty(people, 'businessStopped')
    if (mode === 'nonfunction') Reflect.set(people, 'businessStopped', false)
    if (mode === 'undefined') Reflect.set(people, 'businessStopped', async () => undefined)
    if (mode === 'nonboolean') Reflect.set(people, 'businessStopped', async () => 0)
    if (mode === 'true') Reflect.set(people, 'businessStopped', () => true)
    if (mode === 'false') Reflect.set(people, 'businessStopped', () => false)
    if (mode === 'throwing') Reflect.set(people, 'businessStopped', () => { throw new Error('unreadable stop') })
    if (mode === 'rejecting') Reflect.set(people, 'businessStopped', async () => { throw new Error('unreadable stop') })
    if (retainedMember) people.businessMember = async () => retainedMember
    const door = createAgentDoor({ seed: config.seed, name: 'Synthetic Base', specialist: 'operations', origin: config.origin, db: env.DB, trust: JSON.parse(env.TRUST), now,
      companyPolicy: config.companyPolicy ? { async decide(input, ctx) {
        if (!Object.isFrozen(input) || !Object.isFrozen(input.args) || !Object.isFrozen(input.classes[0].facts) || !Object.isFrozen(input.policy) || !Object.isFrozen(ctx) || !Object.isFrozen(ctx.person) || !Object.isFrozen(ctx.scopes) || 'emit' in ctx || 'approvers' in ctx || 'idempotency_key' in input.args || !ctx.person.active) throw new Error('invalid native policy context')
        const row = await env.DB.prepare('SELECT answer FROM test_company_policy WHERE tool=?').bind(input.tool).first<{ answer: string }>()
        if (row?.answer === 'throw') throw new Error('private native diagnostic')
        return row ? JSON.parse(row.answer) : { decision: 'allow', rule: 'native-default', revision: '1' }
      } } : undefined,
      erasure: config.erasure ? { secret: config.SESSION_SECRET, async fenced(_name, args) {
        return typeof args.id === 'string' && !!await env.DB.prepare("SELECT 1 FROM rer_erasure_operations WHERE entity='record' AND phase='deleting' AND json_extract(subject,'$.id')=?").bind(args.id).first()
      } } : undefined,
      currentScopes: async principal => { const grant = await env.DB.prepare('SELECT scopes FROM test_grants WHERE agent=?').bind(principal.agent.id).first<{ scopes: string }>(); return grant ? JSON.parse(grant.scopes) : principal.scopes },
      tools: config.nativePeople ? tools.filter(tool => tool.name === 'base.people.create') : config.toolNames ? config.toolNames.map(
        (tool: string | Pick<ToolDefinition, 'name' | 'scope' | 'exposure'>) => ({ ...tools[0], ...(typeof tool === 'string' ? { name: tool } : tool) }),
      ) : tools, limits: config.limits, people,
      installer: config.installerKeys === undefined || config.installerKeys === null ? undefined : {
        keys: installerOverride.keys ?? config.installerKeys,
        sponsor: async () => people.person(installerOverride.sponsor ?? (await env.DB.prepare('SELECT claim_id FROM oa_bootstrap WHERE singleton=1').first<{ claim_id: string }>())!.claim_id),
        jobs: [{ id: 'records-write', title: 'Save records', scopes: ['records:read', 'records:write'], specialist: 'operations' }, { id: 'records-read', title: 'Read records', scopes: ['records:read'] }],
      },
      localCredentials: async request => request.headers.get('authorization') === `Bearer ${env.LOCAL_TOKEN}` ? { sponsor: { id: (await env.DB.prepare('SELECT claim_id FROM oa_bootstrap WHERE singleton=1').first<{claim_id:string}>())!.claim_id }, agent: { id: 'synthetic-base-local', name: 'Synthetic Local' }, scopes: ['records:read','records:write','events:read'] } : null,
      resources: config.nativePeople ? [personResource] : [{ uriTemplate: 'synthetic://record/{id}', name: 'Record', scope: config.resourceScope, localDiscoveryScope: config.localDiscoveryScope, classes: ['sensitive'], classify: () => [{ class: 'sensitive', facts: { measure: 1, kind: 'tax' } }], read: async (uri, ctx) => { await env.DB.prepare("INSERT INTO test_contexts(kind) VALUES('read')").run(); const row = await read(uri.split('/').pop()!); return row && row.exposure !== 'hidden' && (!row.exposure.startsWith('service:') || ctx.scopes.includes(row.exposure) && ctx.clientId === row.exposure) ? { json: row, untrusted: true } : null } }],
      onEvent: async event => { await env.DB.prepare('INSERT INTO test_callbacks(id,event) VALUES(?,?)').bind(event.id, JSON.stringify(event)).run() },
    })
    if (path === '/__queue') {
      if (!await doorPerson(auth, request)) return new Response(null, { status: 401 })
      const input = await request.json() as { id: string; override?: Record<string, unknown>; args?: Record<string, unknown> }
      const job = await env.DB.prepare('SELECT saved FROM test_jobs WHERE id=?').bind(input.id).first<{ saved: string }>()
      if (!job) return new Response(null, { status: 404 })
      const saved = JSON.parse(job.saved)
      return Response.json(await door.invoke('synthetic.queue.execute', { id: input.id, ...input.args, idempotency_key: saved.idempotencyKey }, { ...saved, ...input.override }))
    }
    if (path === '/__stop') {
      const person = await doorPerson(auth, request)
      if (!person) return new Response(null, { status: 401 })
      await settings.stop(person.id)
      return Response.json({ ok: true })
    }
    if (path === '/__embedded') {
      const person = await doorPerson(auth, request)
      if (!person) return new Response(null, { status: 401 })
      const input = request.method === 'POST' ? await request.json() as { name?: string; agent?: { id: string; name: string; specialist?: string }; consent?: string; scopes?: string[]; args?: Record<string, unknown> } : null
      return Response.json(await door.invoke(input?.name ?? (input?.args ? 'synthetic.records.write' : 'synthetic.records.list'), input?.args ?? {}, { person, agent: input?.agent ?? { id: 'synthetic-base-embedded', name: 'Synthetic Embedded' }, consent: input?.consent, scopes: input?.scopes ?? ['records:read'] }))
    }
    if (path === '/__emit') { const person = await doorPerson(auth, request); if (!person) return new Response(null, { status: 401 }); await door.emit({ type: 'record.person', uri: 'synthetic://record/synthetic-base-1', person }); return Response.json({ ok: true }) }
    return await door.handle(request) ?? await settings.handle(request) ?? await createAuthHandler(auth)(request) ?? new Response(null, { status: 404 })
  },
}
async function doorPerson(auth: ReturnType<typeof createOperatorAuth>, request: Request) { const session = await auth.getSession(request); return session ? { id: session.operator.id, email: session.operator.email, name: session.operator.displayName, role: session.operator.role, active: true } : null }
