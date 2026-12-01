import { useBookingPresentation } from "./booking-preferences";
import type { ConfirmationLanguage } from "../../locales/client";
import { formatTimezoneLabel } from "../../../shared/timezone-lock";
import type { ChangePolicyDecision } from "../../../shared/change-policy";
import { format, formatLockedTime } from "./invitee-time";
import type { PublicBookingPolicy } from "./types";

type Terms = Pick<PublicBookingPolicy, "rescheduleCutoffMinutes" | "cancellationCutoffMinutes" | "maxInviteeReschedules">;

export function BookingChangeTerms({ policy }: { policy?: Terms }) {
  const { preferences: { language }, t } = useBookingPresentation();
  if (!policy) return null;

  const cutoff = (minutes: number | null) => {
    if (!minutes) return language === "es" ? "hasta que empiece la reserva" : "until the booking starts";
    const time = duration(minutes, language);
    return language === "es" ? `hasta ${time} antes del inicio` : `until ${time} before the start`;
  };
  const reschedule = cutoff(policy.rescheduleCutoffMinutes);
  const cancel = cutoff(policy.cancellationCutoffMinutes);
  const limit = policy.maxInviteeReschedules;
  return <section className="pb-change-terms" aria-label={t("Booking change policy")}>
    <h2>{t("Changing your booking")}</h2>
    <p>{language === "es" ? `Puedes reprogramar ${reschedule} y cancelar ${cancel}.` : `You can reschedule ${reschedule} and cancel ${cancel}.`}</p>
    {limit !== null ? <p>{limit === 0 ? t("Invitee rescheduling is not available for this event.")
      : language === "es" ? `Puedes reprogramar esta reserva hasta ${limit} ${limit === 1 ? "vez" : "veces"}.`
        : `You can reschedule this booking up to ${limit} ${limit === 1 ? "time" : "times"}.`}</p> : null}
  </section>;
}

export function ManageChangeTerms({ decision, timezone, locked = false }: { decision?: ChangePolicyDecision; timezone: string; locked?: boolean }) {
  const { preferences, t } = useBookingPresentation();
  if (!decision) return null;
  const displayTime = (instant: string) => locked
    ? `${formatLockedTime(instant, timezone, preferences, true)} · ${formatTimezoneLabel(instant, timezone)}`
    : format(instant, timezone, preferences);
  return <><BookingChangeTerms policy={decision.effectivePolicy} />
    <p>{t("Reschedule cut-off")}: {displayTime(decision.rescheduleCutoffAt)}.<br />{t("Cancellation cut-off")}: {displayTime(decision.cancellationCutoffAt)}.</p>
    {!decision.rescheduleAllowed ? <p>{t(decision.rescheduleReason === "reschedule_limit"
      ? "This booking has reached its invitee reschedule limit." : "The reschedule cut-off has passed.")}</p> : null}
    {!decision.cancellationAllowed ? <p>{t("The cancellation cut-off has passed.")}</p> : null}
  </>;
}

function duration(minutes: number, language: ConfirmationLanguage) {
  const unit = minutes % 1440 === 0 ? ["day", "día", 1440] as const
    : minutes % 60 === 0 ? ["hour", "hora", 60] as const
      : ["minute", "minuto", 1] as const;
  const count = minutes / unit[2];
  return `${count} ${unit[language === "es" ? 1 : 0]}${count === 1 ? "" : "s"}`;
}
