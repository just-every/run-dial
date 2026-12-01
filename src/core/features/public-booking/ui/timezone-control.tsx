import { useBookingPresentation } from "./booking-preferences";
import { deviceTimezone } from "../../../shared/timezone-choices";
import { TimezonePicker } from "../../../shared/timezone-picker";

export function TimezoneControl({ timezone, hostTimezone, onChange, disabled = false }: { timezone: string; hostTimezone: string; onChange: (zone: string) => void; disabled?: boolean }) {
  const { t } = useBookingPresentation();
  return <section className="dial-timezone-control" aria-label={t("Displayed timezone")}>
    <TimezonePicker label={t("Times in")} accessibleLabel={t("View in timezone")} matchingLabel={t("Matching timezones")} noMatchMessage={t("No matching timezones. Choose a result to change your timezone.")} value={timezone} onChange={onChange} deviceZone={deviceTimezone(hostTimezone)} disabled={disabled} />
  </section>;
}
