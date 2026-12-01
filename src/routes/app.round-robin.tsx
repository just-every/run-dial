import { createFileRoute } from "@tanstack/react-router";
import { RoundRobinWorkspace } from "../core/features/reports/ui/round-robin-workspace";

export const Route = createFileRoute("/app/round-robin")({
  codeSplitGroupings: [],
  component: RoundRobinWorkspace,
});
