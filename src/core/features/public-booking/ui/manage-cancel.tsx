import { useBookingPresentation } from "./booking-preferences";
import { useEffect, useRef, useState } from "react";
import { cancelPrompt } from "./pay-step";
import type { PaymentSummaryView } from "./types";

export function ManageCancel({ payment, disabled, onConfirm, onKeep }: { payment?: PaymentSummaryView; disabled: boolean; onConfirm(reason: string): void; onKeep(): void }) {
  const { t } = useBookingPresentation();
  const [reason, setReason] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  return <section className="mt-5" aria-label={t("Cancel booking")}>
    <p>{payment ? cancelPrompt(payment) : t("Cancel this booking? This cannot be undone.")}</p>
    <label className="pb-manage-reason">{t("Reason (optional)")}<textarea ref={input} disabled={disabled} value={reason} onChange={event => setReason(event.target.value)} /></label>
    <div className="pb-request-actions"><button type="button" className="pb-primary-button" disabled={disabled} onClick={() => onConfirm(reason)}>{t("Confirm cancellation")}</button><button type="button" className="pb-secondary-button" disabled={disabled} onClick={onKeep}>{t("Keep booking")}</button></div>
  </section>;
}
