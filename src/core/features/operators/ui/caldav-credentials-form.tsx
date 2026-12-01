import { useState, type FormEvent } from "react";
import { Button, Input } from "../../../app/ui/primitives";

export function CaldavCredentialsForm({ connected, reconnect, disabled, saving, onConnect }: {
  connected: boolean;
  reconnect: boolean;
  disabled: boolean;
  saving: boolean;
  onConnect: (username: string, password: string) => Promise<boolean | undefined>;
}) {
  const [editing, setEditing] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const saved = await onConnect(String(fields.get("username")), String(fields.get("password")));
    form.reset();
    if (saved) setEditing(false);
  };
  if (connected && !reconnect && !editing) {
    return <Button className="mt-4" variant="secondary" type="button" disabled={disabled} onClick={() => setEditing(true)}>Update CalDAV credentials</Button>;
  }
  return <form className="mt-5 grid max-w-md gap-3" onSubmit={submit}>
    <label className="grid gap-1 text-sm font-semibold">CalDAV username
      <Input name="username" autoComplete="username" maxLength={320} required />
    </label>
    <label className="grid gap-1 text-sm font-semibold">CalDAV password
      <Input name="password" type="password" autoComplete="current-password" maxLength={1024} required />
    </label>
    <p className="text-sm text-soft">Use an app-specific password if your calendar server provides one.</p>
    <Button className="w-fit" type="submit" disabled={disabled}>{saving ? "Connecting…" : connected ? "Reconnect CalDAV" : "Connect CalDAV"}</Button>
  </form>;
}
