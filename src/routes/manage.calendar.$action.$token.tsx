import { createFileRoute } from "@tanstack/react-router";
import { withEditorLeaf } from "../core/features/editor/editor-leaf";
import { InvitationActionPage } from "../core/features/public-booking/ui/invitation-action-page";
import { PublicRecoveryPage } from "../core/features/public-booking/ui/recovery-page";

export const Route = createFileRoute("/manage/calendar/$action/$token")({ component: withEditorLeaf(InvitationActionRoute) });
function InvitationActionRoute() {
  const { action, token } = Route.useParams();
  return action === "reschedule" || action === "cancel" ? <InvitationActionPage action={action} token={token} /> : <PublicRecoveryPage kind="manage" />;
}
