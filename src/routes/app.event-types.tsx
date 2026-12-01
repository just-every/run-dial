import { withEditorLeaf } from "../core/features/editor/editor-leaf";
import { createFileRoute } from "@tanstack/react-router";
import { EventTypesPage } from "../core/features/event-types/ui/event-types-page";


export const Route = createFileRoute('/app/event-types' )({ codeSplitGroupings: [], component: withEditorLeaf(EventTypesRoute) });


function EventTypesRoute() {
  const { shell } = Route.useRouteContext();
  return <EventTypesPage publicOrigin={shell.publicOrigin} />;
}
