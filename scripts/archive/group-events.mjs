// Capacity is host configuration. Seats are the ordinary private booking and
// occurrence records, with the same archive exclusions and erasure custody.
export function validateGroupEvents(name, row) {
  if (name === 'group_waitlist_entries' && !['closed', 'claimed'].includes(row.state)) throw new Error('archive-active-group-waitlist');
  if (name !== 'event_types') return;
  if (![0, 1].includes(row.group_waitlist_enabled) || row.group_waitlist_enabled === 1 && row.group_capacity === null) throw new Error('archive-invalid-group-waitlist');
  if (row.group_capacity === null) return;
  if (!Number.isInteger(row.group_capacity) || row.group_capacity < 2 || row.group_capacity > 1000) throw new Error('archive-invalid-group-capacity');
}
