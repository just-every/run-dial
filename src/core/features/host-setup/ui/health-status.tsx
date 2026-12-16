import { Badge, Card, phoneTapClassName, textLinkClassName } from "../../../app/ui/primitives";
import { SectionHeading } from "../../../app/ui/page-header";
import { usePlatformHealth } from "./platform-health";
import type { HostSetupOverview, ConnectionStatus } from "../steps";
import { operatorTimestamp } from "../../../shared/operator-format";

export function HealthStatus({ state, workspace = "/app" }: { state: HostSetupOverview; workspace?: "/app" | "/setup" }) {
  const { platform, error } = usePlatformHealth();
  return <Card className="p-5 sm:p-6"><SectionHeading icon="link" title="Integrations and delivery" /><p className="mt-2 text-sm text-soft">Times shown in {state.hostTimezone ?? "UTC"}.</p><div className={workspace === "/app" ? "mt-5 grid gap-x-8 gap-y-5 sm:grid-cols-2 xl:grid-cols-3 [&_.connection-heading]:justify-start [&_h3]:mr-1 [&_h3]:min-w-0 [&_h3]:wrap-anywhere [&_h3+span]:capitalize" : "mt-5 grid gap-4"}>
    {workspace === "/app" && state.completedAt && state.availabilityReady && state.calendar.state === "disconnected" ? <div><div className="flex flex-wrap items-center gap-2"><h3 className="font-bold">Dial availability</h3><Badge tone="success">Active</Badge></div><p className="mt-1 text-sm text-soft">Saved hours and confirmed bookings determine your open times.</p><a className={`${textLinkClassName} ${phoneTapClassName} mt-2 inline-block text-[15px]`} href={`${workspace}/settings#calendar-connection`}>Connect an optional Google Calendar</a></div> : <><Connection name="Google Calendar" health={state.calendar} timezone={state.hostTimezone} href={`${workspace}/settings#calendar-connection`} /><a className={`${textLinkClassName} ${phoneTapClassName} w-fit text-[15px]`} href={`${workspace}/settings#calendar-connection`}>Google setup guide</a></>}
    <Connection name="Transactional mail" health={state.mail} timezone={state.hostTimezone} href={`${workspace}/settings#mail-connection`} />
    {(["database", "storage", "queue"] as const).map((name) => {
      const healthy = platform?.checks[name] === "ok";
      const status = platform ? healthy ? "Healthy" : "Unavailable" : error ? "Check unavailable" : "Not yet checked";
      return <div key={name} className={workspace === "/app" ? "flex flex-wrap content-start items-center gap-x-2 gap-y-1" : undefined}>
        <h3 className="font-bold capitalize">{name}</h3>
        {workspace === "/app"
          ? <Badge tone={healthy ? "success" : platform || error ? "danger" : "neutral"}>{status}</Badge>
          : <p className="text-sm text-soft">{status}</p>}
        <p className="w-full text-[13px] text-muted">{platform ? `Last checked ${operatorTimestamp(platform.checkedAt, state.hostTimezone ?? "UTC")}` : "No check time available."}</p>
      </div>;
    })}
    {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
  </div></Card>;
}

function Connection({ name, health, href, timezone }: { name: string; health: ConnectionStatus; href: string; timezone: string | null }) {
  return <div><div className="connection-heading flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold"><a href={href} className={`${phoneTapClassName} underline decoration-[1.5px] underline-offset-4 hover:decoration-gold-deep`}>{name}</a></h3><Badge tone={health.state === "healthy" && health.checkedAt ? "success" : "warning"}>{health.state === "unchecked" || health.checkedAt === null && health.state === "healthy" ? "Not yet checked" : health.state}</Badge></div>{health.reason ? <p className="mt-1 text-sm text-soft">{health.reason.replaceAll("_", " ")}</p> : null}<p className="mt-1 text-[13px] text-muted">{health.checkedAt ? `Last checked ${operatorTimestamp(health.checkedAt, timezone ?? "UTC")}` : "Not yet checked"}</p></div>;
}
