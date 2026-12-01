import type { KnownManagedCalendarEvent } from "../../platform/calendar/types";
import { and, asc, eq, gt, gte, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import { createDatabase } from "../../platform/db/client";
import {
  calendarBusyIntervals,
  calendarBusyReadWindows,
  calendarConnectionCalendars,
  calendarConnections,
  calendarOAuthStates,
  calendarPushChannels,
  providerWebhookEvents,
} from "../../platform/db/provider-schema";
import { healthChangeStatement, recentHealthChanges } from "./health-history";
import { createId, nowIso } from "../../shared/ids";

const noCalendarObligations = `NOT EXISTS(SELECT 1 FROM bookings WHERE calendar_required=1)
  AND NOT EXISTS(SELECT 1 FROM delivery_outbox WHERE kind IN ('calendar_upsert','calendar_cancel') AND state IN ('pending','processing'))
  AND NOT EXISTS(SELECT 1 FROM processor_erasure_requests WHERE kind='calendar_event_cancel' AND state='pending')`;
const accountSwitch = "provider<>? OR (?='caldav' AND account_key IS NOT ?)";
const providerSwitchAllowed = `NOT EXISTS(SELECT 1 FROM calendar_connections WHERE singleton_key='default' AND (${accountSwitch})) OR (${noCalendarObligations})`;
const accountBindings = (provider: CalendarProvider, accountKey?: string) => [provider, provider, accountKey ?? null];
export type CalendarProvider = "google" | "microsoft" | "caldav";

export type CalendarConnectionStatus = "disconnected" | "healthy" | "unhealthy";
export type CalendarSelection = { calendarId: string; purpose: "destination" | "conflict"; conferenceCapable: boolean };
export type CalendarConnectionRecord = {
  provider: CalendarProvider;
  status: CalendarConnectionStatus;
  authorisedByOperatorId: string | null;
  accountEmail: string | null;
  accessTokenCiphertext: string | null;
  refreshTokenCiphertext: string | null;
  accessTokenExpiresAt: string | null;
  syncCursor: string | null;
  lastCheckedAt: string | null;
  lastSuccessfulReadAt: string | null;
  unhealthyCode: string | null;
  selection: CalendarSelection[];
};

export class CalendarConnectionRepository {
  private readonly db;

  constructor(private readonly binding: D1Database) {
    this.db = createDatabase(binding);
  }

  async get(): Promise<CalendarConnectionRecord | undefined> {
    const [connection] = await this.db.select().from(calendarConnections).where(eq(calendarConnections.singletonKey, "default"));
    if (!connection) return undefined;
    const selected = await this.db.select().from(calendarConnectionCalendars).orderBy(asc(calendarConnectionCalendars.purpose), asc(calendarConnectionCalendars.calendarId));
    return {
      provider: connection.provider,
      status: connection.status,
      authorisedByOperatorId: connection.authorisedByOperatorId,
      accountEmail: connection.accountEmail,
      accessTokenCiphertext: connection.accessTokenCiphertext,
      refreshTokenCiphertext: connection.refreshTokenCiphertext,
      accessTokenExpiresAt: connection.accessTokenExpiresAt,
      syncCursor: connection.syncCursor,
      lastCheckedAt: connection.lastCheckedAt,
      lastSuccessfulReadAt: connection.lastSuccessfulReadAt,
      unhealthyCode: connection.unhealthyCode,
      selection: selected.map((entry) => ({
        calendarId: entry.calendarId,
        purpose: entry.purpose,
        conferenceCapable: entry.conferenceCapable,
      })),
    };
  }

  async createOAuthState(input: { id: string; sessionId: string; operatorId: string; expiresAt: string }) {
    await this.db.insert(calendarOAuthStates).values({ ...input, consumedAt: null, createdAt: nowIso() });
  }

  async consumeOAuthState(input: { id: string; sessionId: string; operatorId: string; now: string }) {
    const result = await this.db
      .update(calendarOAuthStates)
      .set({ consumedAt: input.now })
      .where(and(
        eq(calendarOAuthStates.id, input.id),
        eq(calendarOAuthStates.sessionId, input.sessionId),
        eq(calendarOAuthStates.operatorId, input.operatorId),
        isNull(calendarOAuthStates.consumedAt),
        gt(calendarOAuthStates.expiresAt, input.now),
      ))
      .run();
    return result.meta.changes === 1;
  }

  async providerSwitchBlocked(provider: CalendarProvider, accountKey?: string) {
    return Boolean(await this.binding.prepare(`SELECT 1 WHERE NOT (${providerSwitchAllowed})`).bind(...accountBindings(provider, accountKey)).first());
  }

  async saveCredentials(input: {
    provider?: CalendarProvider;
    operatorId: string;
    accessTokenCiphertext: string;
    refreshTokenCiphertext?: string;
    accessTokenExpiresAt?: string;
    accountKey?: string;
  }) {
    const timestamp = nowIso();
    const provider = input.provider ?? "google";
    const accountKey = input.accountKey ?? null;
    const identity = accountBindings(provider, input.accountKey);
    const write = this.db
      .insert(calendarConnections)
      .values({
        singletonKey: "default",
        provider: input.provider ?? "google",
        status: "unhealthy",
        authorisedByOperatorId: input.operatorId,
        accountEmail: null,
        accountKey,
        accessTokenCiphertext: input.accessTokenCiphertext,
        refreshTokenCiphertext: input.refreshTokenCiphertext ?? null,
        accessTokenExpiresAt: input.accessTokenExpiresAt ?? null,
        syncCursor: null,
        channelId: null,
        channelResourceId: null,
        channelExpiresAt: null,
        lastCheckedAt: null,
        lastSuccessfulReadAt: null,
        unhealthyCode: "selection_required",
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .onConflictDoUpdate({
        target: calendarConnections.singletonKey,
        setWhere: sql`(${calendarConnections.provider} = ${provider} AND (${provider} <> 'caldav' OR ${calendarConnections.accountKey} IS ${accountKey})) OR (${sql.raw(noCalendarObligations)})`,
        set: {
          provider,
          accountKey,
          status: "unhealthy",
          authorisedByOperatorId: input.operatorId,
          accessTokenCiphertext: input.accessTokenCiphertext,
          refreshTokenCiphertext: input.refreshTokenCiphertext ?? null,
          accessTokenExpiresAt: input.accessTokenExpiresAt ?? null,
          syncCursor: null,
          channelId: null,
          channelResourceId: null,
          channelExpiresAt: null,
          lastCheckedAt: null,
          lastSuccessfulReadAt: null,
          unhealthyCode: "selection_required",
          updatedAt: timestamp,
        },
      }).toSQL();
    const results = await this.binding.batch([
      healthChangeStatement(this.binding, "unhealthy", "selection_required", timestamp, { sql: providerSwitchAllowed, params: identity }),
      ...["calendar_connection_calendars", "calendar_busy_intervals", "calendar_busy_read_windows", "calendar_push_channels"].map(table => this.binding.prepare(`DELETE FROM ${table}
        WHERE EXISTS(SELECT 1 FROM calendar_connections WHERE singleton_key='default' AND (${accountSwitch})) AND (${providerSwitchAllowed})`).bind(...identity, ...identity)),
      this.binding.prepare(write.sql).bind(...write.params),
    ]);
    return results.at(-1)!.meta.changes === 1;
  }

  recentHealthChanges() { return recentHealthChanges(this.binding); }

  async replaceSelection(destinationCalendarId: string, conflictCalendarIds: string[], descriptors: Map<string, { conferenceCapable: boolean }>, caldavCredential?: string) {
    const timestamp = nowIso();
    const selection = createId();
    const rows: CalendarSelection[] = [
      { calendarId: destinationCalendarId, purpose: "destination", conferenceCapable: descriptors.get(destinationCalendarId)?.conferenceCapable ?? false },
      ...conflictCalendarIds.map((calendarId) => ({ calendarId, purpose: "conflict" as const, conferenceCapable: descriptors.get(calendarId)?.conferenceCapable ?? false })),
    ];
    const guard = caldavCredential ? {
      sql: `EXISTS(SELECT 1 FROM calendar_connections WHERE singleton_key='default' AND provider='caldav' AND status<>'disconnected' AND access_token_ciphertext=?)
        AND (NOT EXISTS(SELECT 1 FROM calendar_connection_calendars WHERE purpose='destination' AND calendar_id<>?) OR (${noCalendarObligations}))`,
      params: [caldavCredential, destinationCalendarId],
    } : undefined;
    const activeSelection = "EXISTS (SELECT 1 FROM calendar_connections WHERE singleton_key='default' AND sync_cursor=?)";
    const writeSelection = (condition = "1", params: string[] = []) => rows.map(row => this.binding
      .prepare(`INSERT INTO calendar_connection_calendars (id, calendar_id, purpose, conference_capable, created_at, updated_at)
        SELECT ?, ?, ?, ?, ?, ? WHERE ${condition}`)
      .bind(createId(), row.calendarId, row.purpose, row.conferenceCapable ? 1 : 0, timestamp, timestamp, ...params));
    if (!guard) {
      await this.binding.batch([
        healthChangeStatement(this.binding, "unhealthy", "selection_changed", timestamp),
        this.binding.prepare("DELETE FROM calendar_connection_calendars"),
        ...writeSelection(),
        this.binding.prepare("UPDATE calendar_connections SET status='unhealthy', last_checked_at=NULL, unhealthy_code='selection_changed', updated_at=? WHERE singleton_key='default'").bind(timestamp),
      ]);
      return true;
    }
    const results = await this.binding.batch([
      healthChangeStatement(this.binding, "unhealthy", "selection_changed", timestamp, guard),
      this.binding.prepare(`UPDATE calendar_connections SET status='unhealthy', last_checked_at=NULL, unhealthy_code='selection_changed', updated_at=?, sync_cursor=? WHERE singleton_key='default' AND (${guard.sql})`)
        .bind(timestamp, selection, ...guard.params),
      ...["calendar_connection_calendars", "calendar_busy_intervals", "calendar_busy_read_windows"].map(table =>
        this.binding.prepare(`DELETE FROM ${table} WHERE ${activeSelection}`).bind(selection)),
      ...writeSelection(activeSelection, [selection]),
      this.binding.prepare("UPDATE calendar_connections SET sync_cursor=NULL WHERE singleton_key='default' AND sync_cursor=?").bind(selection),
    ]);
    return results[1].meta.changes === 1;
  }

  async knownCaldavEvents() {
    return (await this.binding.prepare(`SELECT id AS bookingId, current_occurrence_id AS occurrenceId, calendar_provider_event_id AS providerEventId
      FROM bookings WHERE state IN ('confirmed', 'rescheduled') AND calendar_state='succeeded' AND calendar_provider_event_id LIKE 'caldav:%'`)
      .all<KnownManagedCalendarEvent>()).results;
  }

  async updateCredentials(input: { accessTokenCiphertext: string; refreshTokenCiphertext: string; accessTokenExpiresAt: string }) {
    await this.db.update(calendarConnections).set({ ...input, updatedAt: nowIso() }).where(eq(calendarConnections.singletonKey, "default"));
  }

  async updateSyncCursor(syncCursor: string) {
    await this.db.update(calendarConnections).set({ syncCursor, updatedAt: nowIso() }).where(eq(calendarConnections.singletonKey, "default"));
  }

  async clearSyncCursor() {
    await this.db.update(calendarConnections).set({ syncCursor: null, updatedAt: nowIso() }).where(eq(calendarConnections.singletonKey, "default"));
  }

  async markHealthy(checkAt: string, successfulRead = false, caldavCredential?: string) {
    const timestamp = nowIso();
    const guard = activeHealthGuard(caldavCredential);
    await this.binding.batch([
      healthChangeStatement(this.binding, "healthy", "connection_restored", timestamp, healthChangeGuard(guard)),
      this.binding.prepare(`UPDATE calendar_connections SET status='healthy', last_checked_at=?,
        last_successful_read_at=CASE WHEN ? THEN ? ELSE last_successful_read_at END,
        unhealthy_code=NULL, updated_at=? WHERE singleton_key='default' AND ${guard.sql}`)
        .bind(checkAt, successfulRead ? 1 : 0, checkAt, timestamp, ...guard.params),
    ]);
  }

  /** Each healthy check records the destination's current conferencing capability for readiness. */
  async recordConferenceCapability(calendarId: string, conferenceCapable: boolean) {
    await this.db.update(calendarConnectionCalendars).set({ conferenceCapable })
      .where(and(eq(calendarConnectionCalendars.purpose, "destination"), eq(calendarConnectionCalendars.calendarId, calendarId)));
  }

  async markUnhealthy(code: string, caldavCredential?: string) {
    const timestamp = nowIso();
    const guard = activeHealthGuard(caldavCredential);
    await this.binding.batch([
      healthChangeStatement(this.binding, "unhealthy", code, timestamp, healthChangeGuard(guard)),
      this.binding.prepare(`UPDATE calendar_connections SET status='unhealthy', unhealthy_code=?, updated_at=? WHERE singleton_key='default' AND ${guard.sql}`)
        .bind(code, timestamp, ...guard.params),
    ]);
  }

  async replaceBusyIntervals(input: {
    calendarIds: string[];
    startsAt: string;
    endsAt: string;
    intervals: Array<{ calendarId: string; startsAt: string; endsAt: string; transparency: "opaque" | "transparent"; deleted: boolean }>;
    observedAt: string;
  }) {
    const calendarIds = [...new Set(input.calendarIds)];
    if (calendarIds.length === 0) return;
    const timestamp = nowIso();
    await this.db.batch([
      this.db.delete(calendarBusyIntervals).where(inArray(calendarBusyIntervals.calendarId, calendarIds)),
      // The interval set is a snapshot per conflict calendar. Retaining an
      // older, wider read window after replacing its intervals with a narrower
      // read would make an uncovered range appear safely empty.
      this.db.delete(calendarBusyReadWindows).where(inArray(calendarBusyReadWindows.calendarId, calendarIds)),
      ...input.intervals.map((interval) => this.db.insert(calendarBusyIntervals).values({
        id: createId(),
        ...interval,
        observedAt: input.observedAt,
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
      ...calendarIds.map((calendarId) => this.db.insert(calendarBusyReadWindows).values({
        id: createId(),
        calendarId,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        observedAt: input.observedAt,
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    ]);
  }

  async cachedBusyIntervals(calendarIds: string[], startsAt: string, endsAt: string, newerThan: string) {
    const coverage = await this.db
      .select({ calendarId: calendarBusyReadWindows.calendarId, observedAt: calendarBusyReadWindows.observedAt })
      .from(calendarBusyReadWindows)
      .where(and(
        inArray(calendarBusyReadWindows.calendarId, calendarIds),
        lte(calendarBusyReadWindows.startsAt, startsAt),
        gte(calendarBusyReadWindows.endsAt, endsAt),
        gt(calendarBusyReadWindows.observedAt, newerThan),
      ));
    if (new Set(coverage.map((entry) => entry.calendarId)).size !== calendarIds.length) return undefined;
    const observedAt = coverage.map((entry) => entry.observedAt).sort()[0];
    const intervals = await this.db
      .select()
      .from(calendarBusyIntervals)
      .where(and(
        inArray(calendarBusyIntervals.calendarId, calendarIds),
        lt(calendarBusyIntervals.startsAt, endsAt),
        gt(calendarBusyIntervals.endsAt, startsAt),
        eq(calendarBusyIntervals.deleted, false),
        eq(calendarBusyIntervals.transparency, "opaque"),
      ));
    return { observedAt, intervals };
  }

  async invalidateBusyCache() {
    await this.db.delete(calendarBusyReadWindows);
  }

  async replacePushChannels(channels: Array<{ calendarId: string; providerChannelId: string; providerResourceId: string; expiresAt: string }>) {
    const timestamp = nowIso();
    await this.db.batch([
      this.db.delete(calendarPushChannels),
      ...channels.map((channel) => this.db.insert(calendarPushChannels).values({ id: createId(), ...channel, createdAt: timestamp, updatedAt: timestamp })),
    ]);
  }

  async findPushChannel(providerChannelId: string, providerResourceId: string) {
    const [channel] = await this.db
      .select()
      .from(calendarPushChannels)
      .where(and(eq(calendarPushChannels.providerChannelId, providerChannelId), eq(calendarPushChannels.providerResourceId, providerResourceId)));
    return channel;
  }

  async listPushChannels() {
    return this.db.select().from(calendarPushChannels).orderBy(asc(calendarPushChannels.calendarId));
  }

  async recordWebhook(input: { provider: "google_calendar" | "resend"; providerEventId: string; occurredAt?: string; payloadHash: string }) {
    const timestamp = nowIso();
    const result = await this.db
      .insert(providerWebhookEvents)
      .values({ id: createId(), ...input, occurredAt: input.occurredAt ?? null, receivedAt: timestamp, processedAt: null, state: "received" })
      .onConflictDoNothing()
      .run();
    return result.meta.changes === 1;
  }

  async completeWebhook(provider: "google_calendar" | "resend", providerEventId: string, state: "processed" | "ignored") {
    await this.db
      .update(providerWebhookEvents)
      .set({ state, processedAt: nowIso() })
      .where(and(eq(providerWebhookEvents.provider, provider), eq(providerWebhookEvents.providerEventId, providerEventId)));
  }

  async disconnect() {
    const timestamp = nowIso();
    await this.binding.batch([
      healthChangeStatement(this.binding, "disconnected", "disconnected", timestamp),
      this.binding.prepare("DELETE FROM calendar_connection_calendars WHERE NOT EXISTS(SELECT 1 FROM calendar_connections WHERE provider='caldav')"),
      this.binding.prepare("DELETE FROM calendar_busy_intervals"),
      this.binding.prepare("DELETE FROM calendar_busy_read_windows"),
      this.binding.prepare("DELETE FROM calendar_push_channels"),
      this.binding.prepare("INSERT INTO calendar_connections (singleton_key, provider, status, authorised_by_operator_id, account_email, access_token_ciphertext, refresh_token_ciphertext, access_token_expires_at, sync_cursor, channel_id, channel_resource_id, channel_expires_at, last_checked_at, last_successful_read_at, unhealthy_code, created_at, updated_at) VALUES ('default', 'google', 'disconnected', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'disconnected', ?, ?) ON CONFLICT(singleton_key) DO UPDATE SET status = 'disconnected', authorised_by_operator_id = NULL, account_email = NULL, access_token_ciphertext = NULL, refresh_token_ciphertext = NULL, access_token_expires_at = NULL, sync_cursor = NULL, channel_id = NULL, channel_resource_id = NULL, channel_expires_at = NULL, last_checked_at = NULL, last_successful_read_at = NULL, unhealthy_code = 'disconnected', updated_at = excluded.updated_at")
        .bind(timestamp, timestamp),
    ]);
  }
}

function activeHealthGuard(caldavCredential?: string) {
  return {
    sql: "status<>'disconnected'" + (caldavCredential ? " AND access_token_ciphertext=?" : ""),
    params: caldavCredential ? [caldavCredential] : [],
  };
}

function healthChangeGuard({ sql, params }: ReturnType<typeof activeHealthGuard>) {
  return { sql: `EXISTS (SELECT 1 FROM calendar_connections WHERE singleton_key='default' AND ${sql})`, params };
}
