import { createFileRoute } from "@tanstack/react-router";
import { withEditorLeaf } from "../core/features/editor/editor-leaf";
import { RoutingFormsPage } from "../core/features/routing/ui/editor";

export const Route = createFileRoute("/app/routing-forms")({ component: withEditorLeaf(RoutingFormsPage) });
