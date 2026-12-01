import { Select } from "../../../../app/ui/primitives";
import { SavedMark, SaveFailed } from "../../../../app/ui/autosave/saved-state";
import { useAutosave } from "../../../../app/ui/autosave/use-autosave";
import { writeSetting } from "../../../../app/ui/autosave-setting";
import { bookingLanguage, type ConfirmationLanguage } from "../../../locales/client";

export function BookingLanguage({ eventId, initial, onSaved }: { eventId: string; initial: ConfirmationLanguage; onSaved(language: ConfirmationLanguage): void }) {
  const save = useAutosave(`event:${eventId}:language`, { confirmationLanguage: initial }, async (next, init) => {
    await writeSetting(`/api/app/event-types/${eventId}/confirmation-language`, next, init);
    onSaved(next.confirmationLanguage);
  });
  const status = save.state("confirmationLanguage");
  return <div className="grid gap-2">
    <label htmlFor="event-booking-language" className="flex items-center justify-between gap-2 text-sm font-semibold">Default booking language<SavedMark state={status} /></label>
    <Select id="event-booking-language" aria-describedby={status.failed ? "event-booking-language-error" : undefined} value={save.values.confirmationLanguage} onChange={event => {
      const language = bookingLanguage(event.target.value);
      if (language) save.choose("confirmationLanguage", language);
    }}>
      <option value="en">English</option>
      <option value="es">Spanish</option>
    </Select>
    <p className="text-sm text-soft">Invitees can choose their language on the booking page.</p>
    <SaveFailed id="event-booking-language-error" state={status} what="the booking language" onRetry={save.retry} />
  </div>;
}
