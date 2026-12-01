import { useEffect, useState } from "react";
import { useBookingPresentation } from "./booking-preferences";
import { formatLockedTime } from "./invitee-time";
import { canonicalTimezone, formatTimezoneLabel } from "../../../shared/timezone-lock";

/** Detection is local to the hydrated client; callers send it only with an action. */
export function useBrowserTimezone() {
  const [timezone, setTimezone] = useState<string | null>(null);
  useEffect(() => { setTimezone(canonicalTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone) ?? null); }, []);
  return timezone;
}

export function LockedTimezoneNotice({ timezone }: { timezone: string }) {
  const { preferences, t } = useBookingPresentation();
  return <section className="pb-timezone-bar pb-locked-timezone" aria-label={t("Displayed timezone")}><p>{preferences.language === "es"
    ? <>Los horarios se muestran en <strong>{timezone}</strong> porque la reunión se realiza allí.</>
    : <>Times are shown in <strong>{timezone}</strong> because the meeting happens there.</>}</p></section>;
}

export function LockedBookingTime({ startAt, endAt, timezone, browserTimezone }: { startAt: string; endAt?: string; timezone: string; browserTimezone?: string | null }) {
  const { preferences, t } = useBookingPresentation();
  const display = (value: string, zone: string) => `${formatLockedTime(value, zone, preferences, true)} · ${formatTimezoneLabel(value, zone)}`;
  const range = (zone: string) => <>{display(startAt, zone)}{endAt ? <> – {display(endAt, zone)}</> : null}</>;
  return <><p>{range(timezone)}</p>{browserTimezone && browserTimezone !== timezone ? <p>{t("Your browser time")}: {range(browserTimezone)}</p> : null}</>;
}
