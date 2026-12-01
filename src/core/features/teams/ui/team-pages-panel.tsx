import { Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { api, errorMessage } from "../../../api/client";
import { Card, Input, Select } from "../../../app/ui/primitives";
import { WorkspaceLoadState } from "../../../app/ui/route-load-error";
import { useHydrated } from "../../../app/use-hydrated";
import type { EventTypeRecord } from "../../event-types";
import { TeamPageForm, type TeamSettings } from "./team-page-form";

export function TeamPagesPanel({ events, publicOrigin }: { events: EventTypeRecord[]; publicOrigin: string }) {
  const hydrated = useHydrated();
  const [teams, setTeams] = useState<TeamSettings[]>();
  const [error, setError] = useState("");
  const [selected, setSelected] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const load = useCallback(async () => {
    setError("");
    try {
      const response = await api.api.app.teams.$get();
      if (!response.ok) { setError(await errorMessage(response)); return; }
      setTeams((await response.json()).teams);
    } catch {
      setError("Team booking pages could not be loaded.");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const team = teams?.find(item => item.id === selected);
  function saved(updated: TeamSettings) {
    setTeams(current => current?.some(item => item.id === updated.id)
      ? current.map(item => item.id === updated.id ? updated : item)
      : [...current ?? [], updated]);
    setSelected(updated.id);
    setNotice(updated.handle ? "Team booking page saved." : "Team saved.");
  }

  return <Card className="grid gap-4 p-5 sm:p-6">
    <h2 id="team-pages" className="text-lg font-bold">Team booking pages</h2>
    {teams ? <>
      {teams.length ? <div className="grid gap-2">
        <label htmlFor="team-page-selector" className="text-sm font-semibold">Team</label>
        <Select id="team-page-selector" value={selected} disabled={!hydrated || saving} onChange={event => { setSelected(event.target.value); setNotice(""); }}>
          <option value="">New team</option>
          {teams.map(item => <option key={item.id} value={item.id}>{item.name}{item.handle ? ` (${item.handle})` : ""}</option>)}
        </Select>
      </div> : null}
      {team?.handle ? <div className="grid gap-2">
        <label htmlFor="team-public-link" className="text-sm font-semibold">Shareable link</label>
        <Input id="team-public-link" readOnly value={new URL(`/book/team/${team.handle}`, publicOrigin).href}
          onFocus={event => event.currentTarget.select()} />
        <Link to="/book/team/$teamHandle" params={{ teamHandle: team.handle }} className="text-sm font-semibold underline">
          Open team booking page
        </Link>
      </div> : null}
      <TeamPageForm key={selected} team={team} events={events} saving={saving} setSaving={setSaving} onSave={saved} />
      {notice ? <p role="status" className="text-sm text-soft">{notice}</p> : null}
    </> : <WorkspaceLoadState label="Loading team booking pages…" error={error} onRetry={load} />}
  </Card>;
}
