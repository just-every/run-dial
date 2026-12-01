// Count the same tests and subtests as Node's final TAP summary.
export default async function* testCount(source) {
  for await (const event of source) {
    if (event.type === "test:summary" && event.data.file === undefined) {
      yield `${event.data.counts.tests}\n`;
    }
  }
}
