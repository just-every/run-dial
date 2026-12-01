import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { api } from "../core/api/client";
import { loadApiAccessPage } from "../core/app/loaders";
import { PageHeader } from "../core/app/ui/page-header";
import { Button } from "../core/app/ui/primitives";
import { ApiCredentialsCard } from "../core/features/api-credentials/ui/settings-card";

export const Route = createFileRoute("/app_/api-access")({
  loader: () => loadApiAccessPage(),
  head: () => ({ meta: [{ title: "API access" }] }),
  component: ApiAccess,
});

function ApiAccess() {
  const [signOutError, setSignOutError] = useState(false);
  async function signOut() {
    try {
      if (!(await api.api.auth["sign-out"].$post()).ok) throw new Error("Sign-out failed");
      window.location.assign("/signin");
    } catch { setSignOutError(true); }
  }
  return <main className="mx-auto grid max-w-4xl gap-6 px-4 py-8 sm:px-6">
    <PageHeader title="API access" actions={<Button type="button" variant="secondary" onClick={() => void signOut()}>Sign out</Button>} />
    {signOutError ? <p role="alert">Sign-out failed. Try again.</p> : null}
    <ApiCredentialsCard showConsent={false} />
  </main>;
}
