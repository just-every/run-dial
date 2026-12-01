/** UTC DATE-TIME has second precision; never emit milliseconds or a floating local time. */
export function calendarInstant(value: string) { return new Date(value).toISOString().slice(0, 19).replaceAll("-", "").replaceAll(":", "") + "Z"; }
export function calendarText(value: string) {
  return value.replace(/\r\n|\r|\n/g, "\n").replaceAll("\\", "\\\\").replaceAll(";", "\\;").replaceAll(",", "\\,").replaceAll("\n", "\\n");
}
/** RFC5545 folds at 75 UTF-8 octets including the continuation space. */
export function foldCalendarLine(line: string) {
  const encoder = new TextEncoder();
  let result = "", length = 0;
  for (const character of line) {
    const size = encoder.encode(character).byteLength;
    if (length + size > 75) { result += "\r\n "; length = 1; }
    result += character; length += size;
  }
  return result;
}
