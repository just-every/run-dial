import assert from "node:assert/strict";
import { contract } from "./contract.mjs";
import { runAxe } from "./booking-axe/run-axe.mjs";

contract(["TEAM-002", "AUTH-001"], "owners share a team page whose public document lists only its published, listed events", t =>
  runAxe(t, "scripts/verify-team-booking-pages.mjs"));

contract("TEAM-002", "the team-page migration preserves private teams and their existing event assignments", async t => {
  const { DatabaseSync } = await import("node:sqlite");
  const { migrationFiles } = await import("../scripts/archive/schema.mjs");
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const migrations = await migrationFiles();
  const pageMigration = migrations.findIndex(({ file }) => file === "core/0105_team_booking_pages.sql");
  assert.ok(pageMigration > 0);
  for (const { sql } of migrations.slice(0, pageMigration)) db.exec(sql);
  db.exec(`
    INSERT INTO host_profiles (id, singleton_key, handle, name, title, biography, timezone, created_at, updated_at)
      VALUES ('host-id', 'default', 'host', 'Host', 'Advisor', 'Bio', 'UTC', '2026-12-01', '2026-12-01');
    INSERT INTO event_types (id, status, slug, title, description, duration_minutes, color,
      location_type, location_label, location_value, slot_increment_minutes, minimum_notice_minutes,
      booking_horizon_days, before_buffer_minutes, after_buffer_minutes, created_at, updated_at)
      VALUES ('event-id', 'published', 'intro', 'Intro', '', 30, '#176b5a', 'google_meet',
        'Google Meet', '', 30, 0, 90, 0, 0, '2026-12-01', '2026-12-01');
    INSERT INTO teams VALUES ('team-id', 'Existing team', 'host-id', '2026-12-01', '2026-12-01');
    INSERT INTO team_event_types VALUES ('team-id', 'event-id', '2026-12-01', '2026-12-01');
  `);
  const team = db.prepare("SELECT * FROM teams").get();
  const assignment = db.prepare("SELECT * FROM team_event_types").get();
  db.exec(migrations[pageMigration].sql);
  assert.deepEqual({ ...db.prepare("SELECT * FROM teams").get() }, { ...team, handle: null });
  assert.deepEqual(db.prepare("SELECT * FROM team_event_types").get(), assignment);
});
