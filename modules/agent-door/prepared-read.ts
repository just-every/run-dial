// A read tool whose classifier performs the read (to refuse what the caller may not see, or to classify what it
// returns) would otherwise read twice: the door classifies a call, then runs it. Both steps of one immediate call get
// the same arguments object, so the classifier's read is kept for `run` and taken once. A call that runs later, from
// saved arguments after an approval or review wait, and any other caller, reads afresh.
// This file imports nothing, so an edition may copy it byte for byte beside its own door code.
type Reader = { person: { id: string }; agent: { id: string }; scopes: readonly string[] }

export function preparedRead<A extends object, C extends Reader, T>(read: (args: A, ctx: C) => Promise<T>) {
  const prepared = new WeakMap<object, { reader: string; value: T }>()
  const reader = (ctx: C) => JSON.stringify([ctx.person.id, ctx.agent.id, [...ctx.scopes].sort()])
  return {
    /** For `classify`: read, and keep the value for this call's `run`. */
    async prepare(args: A, ctx: C): Promise<T> {
      prepared.delete(args)
      const value = await read(args, ctx)
      prepared.set(args, { reader: reader(ctx), value })
      return value
    },
    /** For `run`: the value prepared for these arguments by the same reader, else a fresh read. */
    async take(args: A, ctx: C): Promise<T> {
      const kept = prepared.get(args)
      prepared.delete(args)
      return kept && kept.reader === reader(ctx) ? kept.value : read(args, ctx)
    },
  }
}
