import { useEffect, useState, type FormEvent } from "react";
import { api, errorMessage } from "../../../api/client";
import { Button, Card, Input, Select } from "../../../app/ui/primitives";
import { SectionHeading } from "../../../app/ui/page-header";
import { useWorkspaceRead } from "../../../app/workspace-reads";
import { operatorTimestamp } from "../../../shared/operator-format";
import type { BlockedAddressRule, LetterStops } from "../index";

type LetterStop = Awaited<ReturnType<LetterStops["list"]>>[number];

export function BlockedAddressesCard() {
  const [rules, setRules] = useState<BlockedAddressRule[]>([]);
  const [letterStops, setLetterStops] = useState<LetterStop[]>([]);
  const [kind, setKind] = useState<BlockedAddressRule["kind"]>("email");
  const [value, setValue] = useState("");
  const [ready, setReady] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const timezone = useWorkspaceRead<{ timezone: string }>("/api/app/profile")?.timezone;

  async function load() {
    const response = await api.api.app["blocked-addresses"].$get();
    if (!response.ok) throw new Error(await errorMessage(response));
    const loaded = await response.json();
    setRules(loaded.rules);
    setLetterStops(loaded.letterStops);
    setReady(true);
  }
  useEffect(() => { void load().catch(() => setError("Blocking rules could not be loaded. Reload them to retry.")); }, []);

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || working) return;
    setWorking(true); setError(""); setNotice("");
    try {
      const response = await api.api.app["blocked-addresses"].$post({ json: { kind, value } });
      if (!response.ok) { setError(await errorMessage(response)); return; }
      const rule = await response.json() as BlockedAddressRule;
      setRules((current) => current.some((entry) => entry.id === rule.id) ? current : [...current, rule]);
      setValue(""); setNotice("Blocking rule saved.");
    } catch { setError("The result could not be received. Your entry is kept; reload the rules or retry."); }
    finally { setWorking(false); }
  }

  async function remove(id: string) {
    if (working) return;
    setWorking(true); setError(""); setNotice("");
    try {
      const response = await api.api.app["blocked-addresses"][":id"].$delete({ param: { id } });
      if (!response.ok && response.status !== 404) { setError(await errorMessage(response)); return; }
      setRules((current) => current.filter((rule) => rule.id !== id));
      setNotice("Blocking rule removed.");
    } catch { setError("The result could not be received. Reload the rules before trying again."); }
    finally { setWorking(false); }
  }

  async function lift(position: number) {
    if (working) return;
    setWorking(true); setError(""); setNotice("");
    try {
      const response = await api.api.app["letter-stops"][":position"].$delete({ param: { position: String(position) } });
      if (!response.ok && response.status !== 404) { setError(await errorMessage(response)); return; }
      setLetterStops((current) => current.filter((stop) => stop.position !== position));
      setNotice("Dial may send this person letters again.");
    } catch { setError("The result could not be received. Reload the rules before trying again."); }
    finally { setWorking(false); }
  }

  async function reload() {
    setWorking(true); setError("");
    try { await load(); } catch { setError("Blocking rules could not be loaded. Please retry."); }
    finally { setWorking(false); }
  }

  return <Card className="p-5 sm:p-6 xl:col-span-2">
    <SectionHeading icon="shield" title="Blocked addresses" />
    <p className="mt-2 max-w-2xl text-sm leading-6 text-soft">Block new bookings and requests from an email address or exact domain; subdomains and existing records are unaffected. Dial also stops its own email to a blocked address, but not to a blocked domain. It still answers what the person does themselves afterwards, such as cancelling with their own link.</p>
    <p className="mt-2 text-sm leading-6 text-soft">Erasing a person’s last booking or request removes their email rule, but Dial still sends them no letters. Remove domain rules here.</p>
    {error ? <p role="alert" className="mt-4 rounded-[14px] bg-danger-wash p-3 text-sm leading-6 text-danger">{error}</p> : null}
    {notice ? <p role="status" className="mt-4 rounded-[14px] bg-gold-wash p-3 text-sm text-ink">{notice}</p> : null}
    <form className="mt-5" onSubmit={(event) => void add(event)}>
      <fieldset disabled={!ready || working} className="grid gap-3 sm:grid-cols-[12rem_1fr_auto]">
        <label className="grid gap-2 text-sm font-[650] text-ink">Rule type<Select value={kind} onChange={(event) => { setKind(event.target.value as BlockedAddressRule["kind"]); }}><option value="email">Email address</option><option value="domain">Domain</option></Select></label>
        <label className="grid gap-2 text-sm font-[650] text-ink">{kind === "email" ? "Email address to block" : "Domain to block"}<Input type={kind === "email" ? "email" : "text"} value={value} onChange={(event) => { setValue(event.target.value); }} required maxLength={kind === "email" ? 320 : 253} placeholder={kind === "email" ? "person@example.com" : "example.com"} /></label>
        <Button type="submit" className="self-end">{working ? "Saving…" : "Add rule"}</Button>
      </fieldset>
    </form>
    <div className="mt-5 grid gap-2">
      {rules.map((rule) => <div key={rule.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-row px-4 py-3"><div className="min-w-0 flex-1"><p className="break-all text-sm font-semibold">{rule.value}</p><p className="text-[13px] text-muted">{rule.kind === "email" ? "Email address" : "Exact domain"}</p><p className="break-words text-[13px] text-muted">Added by {rule.createdBy.email ?? "a removed operator"} · <time dateTime={rule.createdAt}>{operatorTimestamp(rule.createdAt, timezone)}</time></p></div><Button type="button" variant="secondary" disabled={working} aria-label={`Remove blocking rule for ${rule.value}`} onClick={() => void remove(rule.id)}>Remove</Button></div>)}
      {ready && rules.length === 0 ? <p className="text-sm text-muted">No addresses or domains are blocked.</p> : null}
      {!ready && !error ? <p role="status" className="text-sm text-muted">Loading blocking rules…</p> : null}
    </div>
    {letterStops.length ? <section aria-label="No letters" className="mt-6">
      <h3 className="font-bold text-ink">No letters</h3>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-soft">These people told the company to stop writing. Dial sends them no follow-up messages or poll invitations. They can still book, and mail about their own appointments and payments still goes.{letterStops.length === 200 ? " The latest 200 are shown." : ""}</p>
      <div className="mt-4 grid gap-2">{letterStops.map((stop) => <div key={stop.position} className="flex flex-wrap items-center gap-3 rounded-2xl bg-row px-4 py-3"><div className="min-w-0 flex-1"><p className="break-all text-sm font-semibold">{stop.email}</p><p className="break-words text-[13px] text-muted">{stop.saidTo} · <time dateTime={stop.at}>{operatorTimestamp(stop.at, timezone)}</time></p></div><Button type="button" variant="secondary" disabled={working} aria-label={`Allow letters to ${stop.email} again`} onClick={() => void lift(stop.position)}>Allow letters</Button></div>)}</div>
    </section> : null}
    {error ? <Button type="button" variant="quiet" className="mt-4" disabled={working} onClick={() => void reload()}>Reload rules</Button> : null}
  </Card>;
}
