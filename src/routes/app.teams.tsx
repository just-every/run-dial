import { createFileRoute } from "@tanstack/react-router";
import { withEditorLeaf } from "../core/features/editor/editor-leaf";
import { TeamsPage } from "../core/features/teams/ui/teams-page";

export const Route = createFileRoute("/app/teams")({ codeSplitGroupings: [], component: withEditorLeaf(TeamsPage) });
