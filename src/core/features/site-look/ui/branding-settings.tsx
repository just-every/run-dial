import { useEffect, useState, type FormEvent } from "react";
import { api, errorMessage } from "../../../api/client";
import { SectionHeading } from "../../../app/ui/page-header";
import { Button, Card, Input, Select, fileInputClassName, noticeClassName } from "../../../app/ui/primitives";
import { WorkspaceLoadState } from "../../../app/ui/route-load-error";
import { useHydrated } from "../../../app/use-hydrated";
import { useWorkspaceRead } from "../../../app/workspace-reads";
import { brandMarkBytes } from "../brand-limits";
import { plainPalette } from "../contrast";
import type { SiteLookState } from "../state";
import { paletteRoles, type PaletteRole } from "../stored";

const labels: Record<PaletteRole, string> = {
  background: "Page background",
  ink: "Page text color",
  accent: "Button color",
  buttonInk: "Button text color",
};

export function BrandingSettingsCard() {
  const initial = useWorkspaceRead<SiteLookState>("/api/app/site-look");
  const [brand, setBrand] = useState(initial);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [stale, setStale] = useState(false);
  const [hasUpload, setHasUpload] = useState(false);
  const [removeLogo, setRemoveLogo] = useState(false);
  const hydrated = useHydrated();

  async function load() {
    setError("");
    setNotice("");
    try {
      const response = await api.api.app["site-look"].$get();
      if (!response.ok) throw new Error(await errorMessage(response));
      setBrand(await response.json());
      setHasUpload(false);
      setRemoveLogo(false);
      setStale(false);
    } catch {
      setError("Booking branding could not be loaded.");
    }
  }

  useEffect(() => { if (!initial) void load(); }, [initial]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || stale) return;
    const data = new FormData(event.currentTarget);
    const logo = data.get("logo");
    if (logo instanceof File && !logo.name) data.delete("logo");
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await api.api.app["site-look"].brand.$put({}, { init: { body: data } });
      if (!response.ok) {
        setStale(response.status === 409);
        setError(await errorMessage(response));
        return;
      }
      setBrand(await response.json());
      setHasUpload(false);
      setRemoveLogo(false);
      setNotice("Booking branding saved.");
    } catch {
      setError("The save could not be checked. Reload branding before trying again.");
      setStale(true);
    } finally { setSaving(false); }
  }

  const logo = brand?.siteLook?.mark;
  const contrast = brand?.notes.find(note => note.code === "contrast");
  return <Card id="booking-branding" className="min-w-0 p-5 sm:p-6 xl:col-span-2">
    <SectionHeading icon="gear" title="Booking branding" description="Set the appearance of your public booking pages and embeds." />
    {!brand ? <WorkspaceLoadState label="Loading booking branding…" error={error} onRetry={load} /> :
      <form key={brand.version} className="mt-5 grid gap-4" onSubmit={save}>
        <fieldset disabled={!hydrated || saving || stale} className="grid min-w-0 gap-4" aria-label="Booking branding">
          <input type="hidden" name="version" value={brand.version} />
          <label className="grid gap-2 text-sm font-semibold">
            Appearance
            <Select name="look" defaultValue={brand.siteLook ? brand.look : "site"}>
              <option value="site">Workspace brand</option>
              <option value="plain">Dial default</option>
            </Select>
          </label>
          <div className="grid min-w-0 gap-2">
            {logo ? <img src={logo.url} alt="Current workspace logo" className="max-h-16 max-w-40 object-contain object-left" /> : null}
            <label className="grid min-w-0 gap-2 text-sm font-semibold">
              Workspace logo
              <Input type="file" name="logo" accept="image/png,image/jpeg,image/webp,image/avif" className={fileInputClassName} aria-describedby="booking-logo-hint" disabled={removeLogo} onChange={event => setHasUpload(Boolean(event.target.files?.length))} />
            </label>
            <p id="booking-logo-hint" className="text-sm text-soft">PNG, JPEG, WebP or AVIF, up to {brandMarkBytes / 1000} KB.</p>
            {logo ? <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
              <input type="checkbox" name="removeLogo" checked={removeLogo} disabled={hasUpload} onChange={event => setRemoveLogo(event.target.checked)} /> Remove current logo
            </label> : null}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {paletteRoles.map(role => <label key={role} className="grid min-w-0 gap-2 text-sm font-semibold">
              {labels[role]}
              <Input name={role} pattern="#[a-fA-F0-9]{6}" maxLength={7} defaultValue={brand.overrides.colours?.[role] ?? ""} placeholder={brand.read?.colours[role] ?? plainPalette[role]} aria-describedby="booking-color-hint" />
            </label>)}
          </div>
          <p id="booking-color-hint" className="text-sm text-soft">Enter six-digit hex colors, such as #1d1c1a. Blank fields use the default for the current look. Dial adjusts colors when contrast is too low.</p>
          <label className="grid gap-2 text-sm font-semibold">
            Booking button text
            <Input name="bookingButtonText" maxLength={60} defaultValue={brand.overrides.bookingButtonText ?? ""} placeholder="Confirm booking" aria-describedby="booking-label-hint" />
          </label>
          <p id="booking-label-hint" className="text-sm text-soft">Used on the final confirmation button for free bookings that require no approval.</p>
          <Button className="justify-self-start" type="submit">{saving ? "Saving branding…" : "Save branding"}</Button>
        </fieldset>
        {notice ? <p role="status" className={noticeClassName("success")}>{notice}</p> : null}
        {contrast ? <p className={noticeClassName("warning")}>Adjusted for contrast. {contrast.adjusted.map(change => `${labels[change.role]} uses ${change.used}.`).join(" ")}</p> : null}
        {error ? <p role="alert" className={noticeClassName("error")}>{error}</p> : null}
        {stale ? <Button className="justify-self-start" type="button" variant="secondary" onClick={() => void load()}>Reload branding</Button> : null}
      </form>}
  </Card>;
}
