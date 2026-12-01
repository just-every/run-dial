import { createFileRoute } from "@tanstack/react-router";
import { HostedRoutingForm } from "../core/features/routing/ui/hosted-form";

export const Route = createFileRoute("/routing/$id")({ component: RoutingPage });

function RoutingPage() {
  const { id } = Route.useParams();
  return <HostedRoutingForm key={id} id={id} />;
}
