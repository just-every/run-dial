// November 2026 at an invented yoga studio whose front desk makes many of the bookings, in the CSV templates of
// docs/importing-templates.md. Open 9:00 to 17:00 every day in London. Every person is made up.
const at = local => `${local}:00.000Z`;
/** What Dial makes of each visit, worked out by hand from its starting settings: 4 hours' notice, 60 days ahead. */
export const visits = [
  { id: "plain", start: "2026-11-02T10:00", made: "2026-10-20T12:00", dial: /^Offered at the same time$/, better: "same" },
  { id: "no-email", start: "2026-11-03T10:00", made: "2026-10-20T12:00", email: "", dial: /^Refused on the booking page: the client has no email address\. You could still have entered it yourself$/, better: null, note: /has to tell them themselves: Dial writes them nothing/ },
  { id: "walk-in", start: "2026-11-04T10:00", made: "2026-11-04T10:05", dial: /^Refused on the booking page: .*minimum notice\. You could still have entered it yourself$/, better: null, note: /Written down after it began.*Dial can write down such a visit too/ },
  { id: "walk-in-at-ten-past", start: "2026-11-15T10:10", made: "2026-11-15T10:15", dial: /^Refused: not aligned/, better: "old", note: /as for a walk-in\. Dial offers a start every 15 minutes/ },
  { id: "by-phone", start: "2026-11-05T10:00", made: "2026-11-05T09:20", dial: /^Refused on the booking page: .*entered it yourself$/, better: null, note: /40 minutes ahead.*does not say whether the client or the business/ },
  { id: "late-start", start: "2026-11-06T16:30", made: "2026-11-06T16:00", dial: /^Refused: outside .*minimum notice$/, better: "old" },
  { id: "closed-since", start: "2026-11-09T10:00", made: "2026-10-20T12:00", dial: /^Not known$/, better: null, note: /nothing here says since when/ },
  { id: "cancelled", start: "2026-11-10T10:00", made: "2026-10-20T12:00", status: "cancelled", dial: /^Offered at the same time$/, better: null, note: /does not say when it was cancelled/ },
  { id: "couple-1", start: "2026-11-11T10:00", made: "2026-10-20T12:00", dial: /^Offered at the same time$/, better: null },
  { id: "couple-2", start: "2026-11-11T10:30", made: "2026-10-20T12:05", dial: /^Refused: another visit is booked then/, better: null, note: /does not say whether the two visits belonged together/ },
  { id: "stopped", start: "2026-11-12T10:00", made: "2026-10-20T12:00", dial: /^Refused: Dial may not write to this client$/, better: "old", note: /blocked in Dial today/ },
  { id: "did-not-come", start: "2026-11-13T10:00", made: "2026-10-20T12:00", noShow: "true", dial: /^Offered at the same time$/, better: "same", old: /marked as a no-show/ },
  { id: "came", start: "2026-11-14T10:00", made: "2026-10-20T12:00", noShow: "false", paid: "40.00 EUR", dial: /^Offered at the same time$/, better: "same" },
];
export const mail = "5 confirmations when booked, 8 reminders (1 day and 1 hour before), 0 notices of a change or cancellation, for the 5 bookings offered. 1 cancelled booking without a cancellation time: later mail not known. Which visits were moved is not known from these files, so mail about that is not counted";
const closed = "2026-11-09";
const weekdays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const csv = rows => `${rows.map(row => row.join(",")).join("\n")}\n`;

export function deskFiles(rows = visits) {
  return Object.entries({
    "source.json": JSON.stringify({ version: 1, accountId: "still-water", name: "Still Water Yoga", handle: "still-water", timezone: "Europe/London", capturedAt: "2026-12-02T09:00:00.000Z" }),
    "event-types.csv": csv([["id", "title", "slug", "duration", "description", "color", "listed", "location_type", "location_value"], ["class", "Private class", "private-class", 60, "", "#336699", "true", "in_person", "12 Mill Lane"]]),
    "availability.csv": csv([["event_type_id", "kind", "day", "start", "end"], ...weekdays.map(day => ["class", "weekly", day, "09:00", "17:00"]), ["class", "date", closed, "", ""]]),
    "bookings.csv": csv([["id", "event_type_id", "title", "start", "end", "created_at", "name", "email", "timezone", "location_type", "location_value", "status", "answers", "paid", "no_show"],
      ...rows.map(row => [row.id, "class", "Private class", at(row.start), new Date(Date.parse(at(row.start)) + 3_600_000).toISOString(), at(row.made), "Pat Visitor", row.email ?? `${row.id}@example.invalid`,
        "Europe/London", "in_person", "12 Mill Lane", row.status ?? "confirmed", "", row.paid ?? "", row.noShow ?? ""])]),
  }).map(([name, text]) => ({ name, text }));
}
