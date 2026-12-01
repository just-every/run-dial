import { createFileRoute } from "@tanstack/react-router";
import { DocumentData } from "../core/app/document-data";
import { loadDocument } from "../core/app/loaders";
import { withEditorLeaf } from "../core/features/editor/editor-leaf";
import { PublicEventPage } from "../core/features/public-booking/ui/event-page";
import { PublicRecoveryPage } from "../core/features/public-booking/ui/recovery-page";
import type { PublicEventPayload } from "../core/features/public-booking/ui/types";
import type { PublicTeamPage } from "../core/features/teams/public-page";
import { TeamBookingPage } from "../core/features/teams/ui/public-team-page";

export const Route = createFileRoute("/book/team/$teamHandle")({
  loader: ({ location }) => loadDocument({ data: { path: location.pathname + location.searchStr } }),
  component: withEditorLeaf(TeamRoute),
});

function TeamRoute() {
  const { teamHandle } = Route.useParams();
  const { status, payloadJson, renderInstant } = Route.useLoaderData();
  if (status >= 400) return <PublicRecoveryPage kind="booking" />;
  const payload: PublicTeamPage | PublicEventPayload | null = payloadJson ? JSON.parse(payloadJson) : null;
  if (payload && "team" in payload) return <TeamBookingPage {...payload} />;
  return <DocumentData.Provider value={{ status, payload, renderInstant }}>
    <PublicEventPage handle="team" slug={teamHandle} />
  </DocumentData.Provider>;
}
