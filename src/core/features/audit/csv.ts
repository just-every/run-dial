export const erasureColumns = ["id", "actorType", "actorId", "happenedAt", "action", "subjectKind"] as const;
export const activityColumns = [...erasureColumns, "subjectId", "actorLabel"] as const;
const cell = (value: string | null) => `"${(value ?? "").replace(/^(?:[\t\r\n]|\s*[=+@-])/u, "'$&").replaceAll('"', '""')}"`;
const line = (values: Array<string | null>) => values.map(cell).join(",") + "\r\n";

/** Stream only the columns declared for each public export. */
export function auditCsv<K extends string>(columns: readonly K[], entries: AsyncIterable<Record<K, string | null>>) {
  const encoder = new TextEncoder();
  const iterator = entries[Symbol.asyncIterator]();
  let header = true;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (header) {
        header = false;
        controller.enqueue(encoder.encode(line([...columns])));
        return;
      }
      const next = await iterator.next();
      if (next.done) { controller.close(); return; }
      controller.enqueue(encoder.encode(line(columns.map(column => next.value[column]))));
    },
    async cancel() { await iterator.return?.(); },
  });
}
