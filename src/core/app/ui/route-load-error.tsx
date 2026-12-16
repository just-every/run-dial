import { BrandName } from "./brand-name";
import type { IconName } from "../../shared/drawing/icons";
import { Link, useMatch, useRouter, useRouterState, type ErrorComponentProps } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { boundedWorkspaceRead, clearWorkspaceReads, retryWorkspaceReads, workspaceReadTimeout } from "../workspace-reads";
import { useHydrated } from "../use-hydrated";
import { Button, buttonClassName, PlainLink } from "./primitives";
import loadStyles from "./route-load-error.css?inline";

function rejectedModule(error: unknown) {
  return error instanceof Error && /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Failed to load module script|ChunkLoadError|Loading chunk .+ failed/i.test(error.message);
}

/** A pending or failed first read always has one bounded, actionable recovery state. */
export function WorkspaceLoadState({ error, onRetry, label = "Loading…" }: { error?: unknown; onRetry?: () => void; label?: string }) {
  const router = useRouter();
  const href = useRouterState({ select: state => state.location.pathname + state.location.searchStr });
  const hydrated = useHydrated();
  const [timedOut, setTimedOut] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const loading = retrying || !error && !retryError;
  const failed = timedOut || !loading;

  useEffect(() => {
    if (!loading) return;
    const timeout = setTimeout(() => setTimedOut(true), workspaceReadTimeout);
    return () => clearTimeout(timeout);
  }, [loading, attempt]);

  async function retry() {
    if (retrying) return;
    clearWorkspaceReads();
    setTimedOut(false);
    setRetryError(false);
    setRetrying(true);
    setAttempt(value => value + 1);
    try {
      if (onRetry) await boundedWorkspaceRead(() => onRetry());
      else {
        const revision = retryWorkspaceReads();
        // MatchInner memoizes this callback's result. Change its identity only on Retry.
        router.update({ defaultRemountDeps: () => revision });
        await boundedWorkspaceRead(() => router.invalidate({ sync: true, forcePending: true }));
      }
    } catch {
      setRetryError(true);
    } finally {
      setRetrying(false);
    }
  }

  return <div className={`workspace-load-state ${failed ? "workspace-load-failed" : "workspace-load-waiting"}`} key={attempt}>
    <style>{loadStyles}</style>
    <p role="status" className="workspace-load-pending text-sm text-soft">{label}</p>
    <div className="workspace-load-failure">
      <p role="alert" className="text-sm text-soft">This page could not load.</p>
      {hydrated
        ? <Button type="button" variant="secondary" onClick={() => void retry()}>Retry</Button>
        : <a className={buttonClassName("secondary")} href={href}>Retry</a>}
    </div>
  </div>;
}

export const navigationGroups: ReadonlyArray<{
  title: string;
  links: ReadonlyArray<readonly [string, string, IconName]>;
}> = [
  { title: "Workspace", links: [
    ["Overview", "/app", "home"],
    ["Bookings", "/app/bookings", "calendar"],
    ["Requests", "/app/requests", "mail"],
  ] },
  { title: "Scheduling", links: [
    ["Event types", "/app/event-types", "clock"],
    ["Hours", "/app/settings/hours", "overrides"],
  ] },
  { title: "Account", links: [
    ["Profile", "/app/profile", "user"],
    ["Settings", "/app/settings", "gear"],
  ] },
];
export const navigation = navigationGroups.flatMap(group => group.links);

/** Clients and meeting polls are Bookings' own records until the menu gives them entries of their own (D4). */
export function currentNavigationPath(pathname: string) {
  const path = pathname.replace(/\/+$/, "").replace(/^\/app\/(clients|polls)(?=\/|$)/, "/app/bookings");
  return navigation.map(([, to]) => to).filter(to => path === to || to !== "/app" && path.startsWith(`${to}/`)).sort((left, right) => right.length - left.length)[0];
}

/** The app parent can fail before AppShell exists; keep its recovery inside app chrome. */
function RouteLoadFrame({ children }: { children: ReactNode }) {
  const match = useMatch({ strict: false });
  const pathname = useRouterState({ select: state => state.location.pathname });
  const currentPath = currentNavigationPath(pathname);
  if (!/^\/app(?:\/|$)/.test(pathname) || match.routeId !== "/app" && match.routeId !== "__root__") return children;
  return <div className="operator-workspace min-h-screen bg-paper text-ink lg:grid lg:grid-cols-[16rem_minmax(0,1fr)]">
    <aside className="border-b border-line bg-sidebar px-5 py-6 lg:min-h-screen lg:border-r lg:border-b-0">
      <PlainLink to="/app" className="mb-8 inline-flex min-w-0 max-w-full text-[30px] font-extrabold leading-none tracking-[-.02em]"><BrandName /></PlainLink>
      <nav aria-label="Operator navigation" className="flex flex-wrap gap-1 lg:grid">
        {navigation.map(([label, to]) => <Link key={to} to={to} activeOptions={{ exact: to !== currentPath }} className="flex min-h-11 items-center rounded-[14px] px-3.5 text-[15px] font-[550] text-soft hover:bg-row">{label}</Link>)}
      </nav>
    </aside>
    <main className="app-column mx-auto w-full max-w-[1400px] px-4 py-7 sm:px-7 sm:py-10 lg:px-10">{children}</main>
  </div>;
}

export function RouteLoadPending() {
  return <RouteLoadFrame><WorkspaceLoadState /></RouteLoadFrame>;
}

/** Keep the document Retry outside controls that correctly remain inert until hydration. */
export function WorkspaceBootstrapRecovery() {
  return <div className="workspace-bootstrap-recovery"><WorkspaceLoadState /></div>;
}

/** Only a rejected browser module import needs a fresh document/module cache. */
export function RouteLoadError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  async function retry() {
    clearWorkspaceReads();
    if (rejectedModule(error)) {
      window.location.reload();
      return;
    }
    const revision = retryWorkspaceReads();
    router.update({ defaultRemountDeps: () => revision });
    await router.invalidate({ sync: true, forcePending: true });
    reset?.();
  }
  return <RouteLoadFrame><WorkspaceLoadState error={error ?? true} onRetry={retry} /></RouteLoadFrame>;
}
