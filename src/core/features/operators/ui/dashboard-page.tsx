import { WorkspaceLoadState } from "../../../app/ui/route-load-error";
import { titleOf, useWhose } from "../../../app/use-whose";
import { useWorkspaceRead } from "../../../app/workspace-reads";
import { useHostSetup } from "../../host-setup";
import { SetupChecklist } from "../../host-setup";
import { HealthStatus } from "../../host-setup";
import { Link, useLoaderData } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { api, errorMessage } from "../../../api/client";
import { EmptyState } from "../../../app/ui/empty-state";
import { PageHeader, SectionHeading } from "../../../app/ui/page-header";
import { Badge, Card, buttonClassName, phoneTapClassName, textLinkClassName } from "../../../app/ui/primitives";
import { MiniDial } from "../../../shared/drawing/MiniDial";
import type { EventTypeRecord } from "../../event-types";
import { readProfile, type ProfileRecord } from "../../host-profile";
import { OverviewActivity } from "./overview-activity";

export function DashboardPage() {
  const setup = useHostSetup();
  const initial = useLoaderData({ from: "/app" });
  const [profile, setProfile] = useState<ProfileRecord | null>(initial.profile ?? null);
  const initialEvents = useWorkspaceRead<EventTypeRecord[]>("/api/app/event-types");
  const [eventTypes, setEventTypes] = useState<EventTypeRecord[] | undefined>(initialEvents);
  const [profileError, setProfileError] = useState("");
  const [eventError, setEventError] = useState("");
  useEffect(() => {
    let active = true;
    void api.api.app.profile.$get().then(readProfile).then((current) => {
      if (active) { setProfile(current); setProfileError(""); }
    }).catch((error: unknown) => {
      if (active) setProfileError(error instanceof Error ? error.message : "The host profile could not be loaded. Reload to try again.");
    });
    void api.api.app["event-types"].$get().then(async (response) => {
      if (!response.ok) throw new Error(await errorMessage(response));
      const current = await response.json();
      if (active) setEventTypes(current);
    }).catch((error: unknown) => {
      if (active) setEventError(error instanceof Error ? error.message : "Event types could not be loaded. Reload to try again.");
    });
    return () => { active = false; };
  }, []);
  const whose = useWhose(eventTypes);
  const published = eventTypes?.filter((eventType) => eventType.status === "published").length ?? 0;
  return <div className="grid gap-5">
    <PageHeader title={profile ? "Welcome." : "Scheduling overview"} description={setup.state?.completedAt ? `Signed in as ${initial.operator.email}. Latest bookings and availability requests` : "Review live scheduling configuration and resolve the requirements that keep public booking unavailable."} art={<MiniDial size={56} />} actions={<Link to="/app/event-types/new" className={buttonClassName("primary", "workspace-action")}>New event type</Link>} />
    {profileError ? <WorkspaceLoadState error={profileError} /> : null}
    <div className="grid gap-5 xl:grid-cols-2">
      <OverviewActivity whose={whose} />
    </div>
    <Card className="p-5 sm:p-6">
      <SectionHeading icon="calendar" title="Event types" description={eventTypes ? `${published} published of ${eventTypes.length} configured.` : eventError ? "Event types unavailable." : "Loading event types…"} action={<Link to="/app/event-types" className={`${textLinkClassName} ${phoneTapClassName} text-[15px]`}>Manage</Link>} />
      {!eventTypes ? <WorkspaceLoadState error={eventError} label="Loading event types…" /> : null}
      {eventTypes?.length ? <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {eventTypes.map((eventType) => <Link key={eventType.id} to="/app/event-types/$id" params={{ id: eventType.id }}
          className="grid min-w-0 content-start gap-2 rounded-xl border border-line-soft p-4 transition-colors hover:border-line hover:bg-row">
          <span className="flex items-center gap-2">
            <span aria-hidden="true" className="h-5 w-1 shrink-0 rounded-full" style={{ backgroundColor: eventType.color }} />
            <strong className="min-w-0 wrap-anywhere text-base font-bold">{titleOf(eventType.title, whose(eventType))}</strong>
          </span>
          <small className="wrap-anywhere text-sm text-soft">{eventType.durationMinutes} minutes · {eventType.locationLabel}</small>
          <span><Badge tone={eventType.status === "published" ? "success" : eventType.status === "disabled" ? "danger" : "warning"}>{eventType.status}</Badge></span>
        </Link>)}
      </div> : eventTypes ? <p className="mt-5 text-sm leading-6 text-soft">No event types are configured yet.</p> : null}
    </Card>
    {setup.state ? <SetupChecklist state={setup.state} workspace="/app" /> : <WorkspaceLoadState error={setup.error} label="Loading setup…" />}
    {setup.state ? <HealthStatus state={setup.state} /> : null}
    {profile === null && !profileError ? <EmptyState title="Host profile not configured" description="Add the host identity before publishing a scheduling page." action={<Link to="/app/profile" className={buttonClassName()}>Set up host profile</Link>} /> : null}
  </div>;
}
