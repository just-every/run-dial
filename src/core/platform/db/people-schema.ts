import { sqliteTable, text } from "drizzle-orm/sqlite-core";

/** Another person who takes bookings here, or, without a handle, an API partition on the first person's calendar. */
export const apiHosts = sqliteTable("api_hosts", {
  id: text("id").primaryKey(),
  handle: text("handle"),
  name: text("name"),
});

export const apiEventHosts = sqliteTable("api_event_hosts", {
  eventTypeId: text("event_type_id").primaryKey(),
  hostId: text("host_id").notNull(),
});
