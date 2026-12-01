import { createFileRoute } from "@tanstack/react-router";
import { withEditorLeaf } from "../core/features/editor/editor-leaf";
import { IntakeFormsPage } from "../core/features/routing/ui/intake-forms-page";

export const Route = createFileRoute("/app/intake-forms")({ codeSplitGroupings: [], component: withEditorLeaf(IntakeFormsPage) });
