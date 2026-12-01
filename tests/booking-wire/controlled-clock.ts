const WallDate = Date;
let wireTime: number | undefined;

class WireDate extends WallDate {
  constructor(value?: string | number) { super(value === undefined ? WireDate.now() : value); }
  static now() { return wireTime ?? WallDate.now(); }
}

// The Worker and its booking coordinator both use the same opt-in test clock.
export async function readControlledClock(db: D1Database) {
  const row = await db.prepare("SELECT value FROM wire_controls WHERE name='test-clock'").first<{ value: number }>();
  wireTime = row?.value;
  globalThis.Date = WireDate as DateConstructor;
}
