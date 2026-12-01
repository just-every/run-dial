import { useState } from "react";
import { useLoaderData } from "@tanstack/react-router";
import { api, errorMessage } from "../../../api/client";
import { useWorkspaceRead } from "../../../app/workspace-reads";
import { PageHeader } from "../../../app/ui/page-header";
import { Button, noticeClassName, textLinkClassName } from "../../../app/ui/primitives";
import type { PublishedForm, IntakeForm, SavedForm } from "../types";
import { FormEditor, type BookingDestination } from "./form-editor";

export function IntakeFormsPage() {
  const { publicOrigin } = useLoaderData({ from: "/app" });
  const initial = useWorkspaceRead<{ forms: SavedForm[] }>("/api/app/routing-forms");
  const events = useWorkspaceRead<BookingDestination[]>("/api/app/event-types");
  const [local, setLocal] = useState<PublishedForm[]>();
  const [selected, setSelected] = useState<string | undefined>();
  const [notice, setNotice] = useState("");
  const forms = local ?? initial?.forms.filter((form): form is PublishedForm => "defaultMessage" in form) ?? [];
  const current = forms.find(form => form.id === selected);

  async function publish(form: IntakeForm) {
    const door = api.api.app["routing-forms"];
    const response = current
      ? await door[":id"].$put({ param: { id: current.id }, json: { form, updatedAt: current.updatedAt } })
      : await door.$post({ json: form });
    if (!response.ok) throw new Error(await errorMessage(response));
    const saved = await response.json() as PublishedForm;
    setLocal(current ? forms.map(form => form.id === saved.id ? saved : form) : [...forms, saved]);
    setSelected(saved.id);
    setNotice(current?.hosted ? "Changes published." : "Intake form published.");
  }

  const shareUrl = current?.hosted ? new URL(`/intake/${current.id}`, publicOrigin).href : undefined;
  return <div className="grid gap-6">
    <PageHeader title="Intake forms" description="Ask invitees a few questions and send them to the right booking page." />
    {initial && events ? <>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" aria-pressed={!selected} onClick={() => { setSelected(undefined); setNotice(""); }}>New form</Button>
        {forms.map(form => <Button key={form.id} type="button" variant="secondary" aria-pressed={form.id === selected}
          onClick={() => { setSelected(form.id); setNotice(""); }}>{form.title}</Button>)}
      </div>
      {notice ? <p className={noticeClassName("success")} role="status">{notice}</p> : null}
      {shareUrl ? <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <a href={shareUrl} className={`${textLinkClassName} break-all`}>{shareUrl}</a>
        <Button type="button" variant="secondary" onClick={async () => {
          try { await navigator.clipboard.writeText(shareUrl); setNotice("Link copied."); }
          catch { setNotice("Select and copy the link above."); }
        }}>Copy public link</Button>
      </div> : null}
      <FormEditor key={current ? `${current.id}:${current.updatedAt}` : "new"} initial={current} events={events} onPublish={publish} />
    </> : <p role="alert">Intake forms or event types could not be loaded. Reload the page to try again.</p>}
  </div>;
}
