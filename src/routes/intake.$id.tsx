import { createFileRoute } from "@tanstack/react-router";
import { IntakePage } from "../core/features/routing/ui/intake-page";

export const Route = createFileRoute("/intake/$id")({ component: IntakePage });
