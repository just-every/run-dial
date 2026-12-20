import { Hono } from "hono";
import { hashToken } from "../../platform/auth/tokens";
import { createId, nowIso } from "../../shared/ids";
import { validate } from "../../shared/validation";
import { opportunityBookings } from "../bookings";
import { opportunityInput, outcomeInput } from "./request-schemas";
import { bookingAllowed, idempotent, refusal, type ApiEnvironment } from "./support";

export const opportunityRoutes = new Hono<ApiEnvironment>()
  // Keep both private identifiers out of query strings, logs and mutation receipts.
  .post("/api/v1/booking-outcomes", validate("json", outcomeInput), async c => {
    c.set("inertMutation", true);
    const db = c.get("apiDatabase"), credential = c.get("apiCredential");
    const { installationId, opportunityId, limit, offset } = c.req.valid("json");
    const hostId = credential.hostId;
    if (!hostId || !await db.prepare(`SELECT 1 FROM api_credentials t
      JOIN api_oauth_applications a ON a.id=t.oauth_application_id
      WHERE t.id=? AND t.oauth_grant_id IS NULL AND a.grant_type='client_credentials'
        AND a.opportunity_installation_id=? AND a.host_id=? AND t.host_id=a.host_id
        AND a.team_id IS NULL AND t.team_id IS NULL`).bind(credential.id, installationId, hostId).first()) {
      return refusal(c, 403, "installation_forbidden", "Use the host and installation registered for this machine application.");
    }
    return c.json(await opportunityBookings(db, { installationId, opportunityId, hostId }, { limit, offset }));
  })
  .post("/api/v1/booking-opportunities", validate("json", opportunityInput), async c => {
    const db = c.get("apiDatabase"), credential = c.get("apiCredential");
    const input = c.req.valid("json");
    const source = await db.prepare(`SELECT a.id, a.opportunity_installation_id AS installationId
      FROM api_credentials t JOIN api_oauth_applications a ON a.id=t.oauth_application_id
      WHERE t.id=? AND t.oauth_grant_id IS NULL AND a.grant_type='client_credentials'`)
      .bind(credential.id).first<{ id: string; installationId: string }>();
    if (!source || source.installationId !== input.installationId) {
      return refusal(c, 403, "installation_forbidden", "Use the installation registered for this machine application.");
    }
    const booking = await bookingAllowed(c, credential, input.bookingReference);
    if (!booking || booking.imported) return refusal(c, 404, "not_found", "This booking is unavailable.");

    c.set("inertMutation", true);
    return idempotent(c, input, async () => {
      // The API receipt covers one bearer. Keep the application retry identity
      // across token renewal too, without storing the caller's key.
      const hash = await hashToken(`opportunity:${source.id}:${c.req.header("Idempotency-Key")}`, c.get("runtime").SESSION_SECRET);
      const bookingId = booking.id, now = nowIso();
      // Compare and append in one statement. A correction must name this
      // booking's latest receipt, even after removal or a move to a new time.
      const receipt = await db.prepare(`INSERT INTO booking_opportunities
        (id, booking_id, revision, installation_id, opportunity_id, application_id, recorded_at, request_hash)
        SELECT ?, b.id, COALESCE(p.revision,0)+1, a.opportunity_installation_id, ?, a.id, ?, ?
        FROM bookings b JOIN api_credentials t ON t.id=?
        JOIN api_oauth_applications a ON a.id=t.oauth_application_id
        LEFT JOIN booking_opportunities p ON p.id=(SELECT id FROM booking_opportunities
          WHERE booking_id=b.id ORDER BY revision DESC LIMIT 1)
        WHERE b.id=? AND b.event_type_id=? AND p.id IS ? AND p.opportunity_id IS NOT ?
          AND (p.opportunity_id IS NULL OR p.installation_id=a.opportunity_installation_id)
          AND (t.host_id IS NULL OR t.host_id=COALESCE((SELECT host_id FROM api_event_hosts WHERE event_type_id=b.event_type_id),
            (SELECT id FROM host_profiles WHERE singleton_key='default')))
          AND (t.team_id IS NULL OR EXISTS (SELECT 1 FROM team_event_types WHERE team_id=t.team_id AND event_type_id=b.event_type_id))
          AND t.revoked_at IS NULL AND t.expires_at>? AND a.revoked_at IS NULL AND a.expires_at>?
          AND NOT EXISTS (SELECT 1 FROM person_erasure_locks WHERE email=b.invitee_email_folded)
        ON CONFLICT(request_hash) DO NOTHING RETURNING id, revision, recorded_at AS recordedAt`)
        .bind(createId(), input.opportunityId, now, hash, credential.id, bookingId, booking.eventTypeId,
          input.supersedes, input.opportunityId, now, now).first();
      if (receipt) return { status: 201, body: receipt, bookingId };

      const duplicate = await db.prepare(`SELECT id, revision, recorded_at AS recordedAt FROM booking_opportunities r
        WHERE booking_id=? AND application_id=? AND opportunity_id IS ? AND request_hash=?
        AND (SELECT id FROM booking_opportunities WHERE booking_id=? AND revision=r.revision-1) IS ?`)
        .bind(bookingId, source.id, input.opportunityId, hash, bookingId, input.supersedes).first();
      if (duplicate) return { status: 200, body: duplicate, bookingId };
      return { status: 409, bookingId, body: { error: { code: "association_conflict",
        message: "Check the installation, booking, retry key and last association receipt.", request_id: createId() } } };
    });
  });
