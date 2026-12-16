import { BrandName } from "./brand-name";
import { installWorkspaceReads, WorkspaceReadsContext, type WorkspaceReads } from "../workspace-reads";
import { PlatformHealthProvider } from "../../features/host-setup/ui/platform-health";
import { useHydrated } from "../use-hydrated";
import { OwnerEditorShell } from "../../features/editor/owner-editor";
import { useHostSetup } from "../../features/host-setup/ui/use-host-setup";
import { CopyBookingLink } from "../../features/host-setup/ui/copy-booking-link";
import type { BookingLink } from "../../features/host-setup/service";
import { Link, Outlet, useRouterState, useLoaderData } from "@tanstack/react-router";
import { Suspense, use, useEffect, useInsertionEffect, useRef, useState } from "react";
import { api } from "../../api/client";
import { readProfile } from "../../features/host-profile/read-profile";
import { Button, buttonClassName, PlainLink } from "./primitives";
import { Icon } from "../../shared/drawing/icons";
import { BrandMark } from "../../features/public-booking";
import { currentNavigationPath, navigationGroups, RouteLoadPending, WorkspaceBootstrapRecovery } from "./route-load-error";

type ProfileSummary = { name: string; title: string; handle: string };

export function AppShell() {
  const initial = useLoaderData({ from: "/app" });
  return <Suspense fallback={<RouteLoadPending />}><WorkspaceShell reads={initial.reads} /></Suspense>;
}

function WorkspaceShell({ reads: pending }: { reads: WorkspaceReads | Promise<WorkspaceReads> }) {
  const reads = pending instanceof Promise ? use(pending) : pending;
  useInsertionEffect(() => { installWorkspaceReads(reads); }, [reads]);
  return <WorkspaceReadsContext.Provider value={reads}><PlatformHealthProvider><AppShellContent /></PlatformHealthProvider></WorkspaceReadsContext.Provider>;
}

function AppShellContent() {
  // The runtime inserts an exit immediately after each registered brand link.
  // Register only once React owns the surrounding server-rendered siblings.
  const hydrated = useHydrated();
  const setup = useHostSetup();
  const menuButton = useRef<HTMLButtonElement>(null);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const initial = useLoaderData({ from: "/app" });
  const [profile, setProfile] = useState<ProfileSummary | null>(initial.profile ?? null);
  const [profileError, setProfileError] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    let active = true;
    void api.api.app.profile.$get().then(readProfile).then((current) => {
      if (active) { setProfile(current); setProfileError(""); }
    }).catch((error: unknown) => {
      if (active) setProfileError(error instanceof Error ? error.message : "The host profile could not be loaded. Reload to try again.");
    });
    return () => { active = false; };
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") { setMenuOpen(false); menuButton.current?.focus(); } };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [menuOpen]);

  async function signOut() {
    window.dispatchEvent(new Event("dial:auth-lost"));
    await api.api.auth["sign-out"].$post();
    window.location.assign("/signin");
  }

  return (
    <>
    <div data-operator-ready={hydrated} inert={!hydrated} className="operator-workspace min-h-screen bg-paper text-ink lg:grid lg:grid-cols-[16rem_minmax(0,1fr)]">
      {initial.editorConfigured ? <OwnerEditorShell /> : null}
      <div className="hidden border-r border-line bg-sidebar lg:block">
        <aside className="sticky top-0 flex h-screen flex-col overflow-y-auto px-4 py-6">
          <SidebarContent hydrated={hydrated} bookingLink={setup.state?.links[0]} pathname={pathname} profile={profile} profileError={profileError} onSignOut={signOut} />
        </aside>
      </div>
      <header className="sticky top-0 z-20 flex min-h-16 items-center justify-between gap-3 border-b border-line bg-sidebar px-4 py-2 lg:hidden">
        <PlainLink to="/app" className="inline-flex min-h-11 min-w-0 items-center gap-2 text-xl font-extrabold tracking-[-.02em] sm:text-2xl"><BrandMark /><BrandName ready={hydrated} /></PlainLink>
        <Button ref={menuButton} variant="secondary" className="shrink-0 px-4" type="button" disabled={!hydrated} aria-expanded={menuOpen} aria-controls="operator-mobile-navigation" onClick={() => setMenuOpen((open) => !open)}>
          Menu
        </Button>
        {menuOpen ? <div id="operator-mobile-navigation" className="absolute inset-x-4 top-[calc(100%+0.5rem)] max-h-[calc(100dvh-5.5rem)] overflow-y-auto rounded-[20px] bg-card p-3 shadow-panel"><SidebarContent hydrated={hydrated} bookingLink={setup.state?.links[0]} pathname={pathname} profile={profile} profileError={profileError} onSignOut={signOut} onNavigate={() => { setMenuOpen(false); menuButton.current?.focus(); }} compact /></div> : null}
      </header>
      <main className="app-column mx-auto w-full max-w-[1400px] px-4 py-7 sm:px-7 sm:py-10 lg:px-10"><Outlet /></main>
    </div>
    {!hydrated ? <WorkspaceBootstrapRecovery /> : null}
    </>
  );
}

function SidebarContent({ hydrated, bookingLink, pathname, profile, profileError, onSignOut, onNavigate, compact = false }: { hydrated: boolean; bookingLink?: BookingLink; pathname: string; profile: ProfileSummary | null; profileError: string; onSignOut: () => Promise<void>; onNavigate?: () => void; compact?: boolean }) {
  const currentPath = currentNavigationPath(pathname);
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      {!compact ? <PlainLink to="/app" className="mb-11 ml-[5.5px] inline-flex shrink-0 items-center gap-2.5 text-[26px] font-extrabold leading-none tracking-[-.02em]"><BrandMark /><BrandName ready={hydrated} /></PlainLink> : null}
      <nav aria-label="Operator navigation" className="grid gap-5">
        {navigationGroups.map(({ title, links }) => <div key={title} role="group" aria-label={title} className="grid gap-1">
          <p className="px-3 text-xs font-bold uppercase tracking-wider text-muted">{title}</p>
          {links.map(([label, to, icon]) => {
            const active = to === currentPath;
            return <Link key={label} to={to} activeOptions={{ exact: !active }} aria-current={active ? "page" : undefined} onClick={onNavigate} className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-[15px] leading-[1.2] transition-colors ${active ? "bg-gold-wash font-bold text-ink" : "font-[550] text-soft hover:bg-row"}`}>
              <Icon name={icon} className="line-icon h-5 w-5" />{label}
              {active ? <span aria-hidden="true" className="ml-auto size-2 rounded-full bg-gold" /> : null}
            </Link>;
          })}
        </div>)}
      </nav>
      {bookingLink ? <div className="mt-5 grid"><CopyBookingLink link={bookingLink} /></div> : null}
      <div className="mt-3 grid gap-3">
        {profile ? <Link to="/book/$handle" params={{ handle: profile.handle }} onClick={onNavigate} className={buttonClassName("secondary", "w-full")}>View booking page</Link> : null}
      </div>
      <div className={`${compact ? "mt-4" : "mt-auto pt-6"} grid grid-cols-1 gap-2`}>
        <div className="mt-2 flex min-w-0 items-center gap-3 border-t border-line-soft pt-4">
          <span aria-hidden="true" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-gold-wash text-[15px] font-extrabold text-ink">{initials(profile?.name ?? "Host")}</span>
          <div className="min-w-0"><p className="truncate text-[15px] font-bold">{profileError ? "Host unavailable" : profile?.name ?? "Host not configured"}</p><p className="truncate text-[13px] text-muted">{profile?.title ?? "Set up your host profile"}</p></div>
        </div>
        {profileError ? <p role="alert" className="mb-4 text-sm text-danger">{profileError}</p> : null}
        <Button variant="quiet" className="ml-13 justify-self-start" type="button" onClick={() => void onSignOut()}>Sign out</Button>
      </div>
    </div>
  );
}

function initials(value: string) {
  return value.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
}
