export const zone = "Europe/London", weekly = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
export const day = offset => new Date(Date.now() + (20 + offset) * 86_400_000).toISOString().slice(0, 10);
/** One person's half of an old account, in the CSV templates of docs/importing-templates.md. */
export const saved = (handle, name, visits) => Object.entries({
  "source.json": JSON.stringify({ version: 1, accountId: `old-studio-${handle}`, name, handle, timezone: zone, capturedAt: new Date().toISOString() }),
  "event-types.csv": `id,title,slug,duration,description,color,listed,location_type,location_value\nsixty,Massage with ${name},massage-${handle},60,,#336699,true,in_person,12 Mill Lane\n`,
  "availability.csv": `event_type_id,kind,day,start,end\n${weekly.map(weekday => `sixty,weekly,${weekday},09:00,17:00`).join("\n")}\n`,
  "bookings.csv": `id,event_type_id,title,start,end,created_at,name,email,timezone,location_type,location_value,status,answers,paid\n${visits.map(({ id, on, who, email = `${who.toLowerCase()}@example.invalid`, status = "confirmed", paid = "" }) =>
    `${id},sixty,Massage,${on}T10:00:00.000Z,${on}T11:00:00.000Z,2026-01-05T09:00:00.000Z,${who},${email},${zone},in_person,12 Mill Lane,${status},,${paid}`).join("\n")}\n`,
}).map(([file, text]) => ({ name: file, text }));
