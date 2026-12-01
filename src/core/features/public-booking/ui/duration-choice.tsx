import { useBookingPresentation } from "./booking-preferences";

export function DurationChoice({ options, selected, disabled, onChange }: { options: number[]; selected: number; disabled: boolean; onChange: (duration: number) => void }) {
  const { t } = useBookingPresentation();
  if (options.length < 2) return null;
  return <div className="pb-duration-options" role="group" aria-label={t("Meeting duration")}><p>{t("Duration")}</p><div>{options.map(duration => <button type="button" key={duration} className="pb-secondary-button" aria-pressed={duration === selected} disabled={disabled} onClick={() => onChange(duration)}>{duration} {t("minutes")}</button>)}</div></div>;
}
