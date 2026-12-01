import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { api } from "../core/api/client";
import { loadApiAccessPage } from "../core/app/loaders";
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
    <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line-soft pb-5">
      <h1 className="text-[34px] font-extrabold leading-tight tracking-[-.02em] text-ink">API access</h1>
      <Button type="button" variant="secondary" onClick={() => void signOut()}>Sign out</Button>
    </header>
    {signOutError ? <p role="alert">Sign-out failed. Try again.</p> : null}
    <ApiCredentialsCard showConsent={false} />
  </main>;
}
