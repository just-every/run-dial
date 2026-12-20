export class ToolRefusal extends Error {
  code: string
  details: Record<string, unknown>
  /** `message` says what happened, naming the record; `details.next` (or the code's entry in the answers table) says what the agent can do next. */
  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message); this.name = 'ToolRefusal'; this.code = code; this.details = details
  }
}
export const json = (value: unknown, status = 200, headers: HeadersInit = {}) => Response.json(value, { status, headers: { 'cache-control': 'no-store', ...headers } })
export const error = (code: string, status = 400, fields: Record<string, unknown> = {}) => json({ code, ...fields }, status)
