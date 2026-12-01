import { SettingReadState, useSettingRead, writeSetting } from "../../../../app/ui/autosave-setting";
import { SavedMark, SaveFailed } from "../../../../app/ui/autosave/saved-state";
import { useAutosave } from "../../../../app/ui/autosave/use-autosave";

type Setting = { enabled: boolean };

export function NoShowRebooking({ eventId }: { eventId: string }) {
  const path = `/api/app/event-types/${eventId}/no-show-rebooking`;
  const read = useSettingRead<Setting>(path);
  return read.value
    ? <RebookingField path={path} eventId={eventId} initial={read.value} />
    : <SettingReadState error={read.error} retry={read.retry} />;
}

function RebookingField({ path, eventId, initial }: { path: string; eventId: string; initial: Setting }) {
  const save = useAutosave(`event:${eventId}:no-show-rebooking`, initial,
    (next, init) => writeSetting(path, next, init));
  const state = save.state("enabled");
  const failure = `no-show-rebooking-save-${eventId}`;
  const help = `no-show-rebooking-help-${eventId}`;
  return <div className="grid gap-2">
    <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
      <input className="h-5 w-5 accent-ink" type="checkbox" aria-label="Email the invitee when marked as a no-show"
        aria-describedby={state.failed ? `${help} ${failure}` : help}
        checked={save.values.enabled} onChange={event => save.choose("enabled", event.target.checked)} />
      Email the invitee when marked as a no-show
      <SavedMark state={state} />
    </label>
    <p id={help} className="text-sm text-soft">For published event types that accept bookings, Dial sends one email per booking with a link to choose a new time.</p>
    <SaveFailed id={failure} state={state}
      what="the no-show email setting" choice onRetry={save.retry} />
  </div>;
}
