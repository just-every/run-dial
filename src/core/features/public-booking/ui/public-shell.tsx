import { useBookingPresentation } from "./booking-preferences";
import { HostAvatar } from "../../host-profile";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState, type CSSProperties, type PropsWithChildren } from "react";
import { clientMount } from "../../../app/public-mount";
import { useBookingLook } from "../../../app/document-data";
import type { PublicEvent, PublicProfile } from "./types";
import { BrandMark } from "./brand-mark";
import { Icon } from "../../../shared/drawing/icons";

export function PublicTheme({ children }: PropsWithChildren) {
  const { theme } = clientMount.deploymentConfig;
  const look = useBookingLook();
  const colours = look?.colours;
  const style = {
    "--dial-primary": theme.primary,
    "--dial-accent": theme.accent,
    "--dial-radius": theme.radius,
    ...(colours && {
      "--pb-brand-background": colours.background,
      "--pb-brand-ink": colours.ink,
      "--pb-brand-button": colours.accent,
      "--pb-brand-button-ink": colours.buttonInk,
    }),
    ...(colours && look?.fontFamily && { "--pb-brand-font": look.fontFamily }),
  } as CSSProperties & Record<string, string>;
  return <div className="pb-theme" data-workspace-brand={colours ? "" : undefined} style={style}>{children}</div>;
}

export function PublicHeader({ profilePath, embedded = false, step }: { profilePath?: string; embedded?: boolean; step?: 1 | 2 | 3 }) {
  const { t } = useBookingPresentation();
  const look = useBookingLook();
  const mark = look?.mark;
  const name = look?.name;
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const ownerName = name ?? clientMount.deploymentConfig.owner?.name;
  const brand = <>{mark ? <img className="pb-brand-logo" src={mark.url} alt={ownerName ? "" : "Workspace logo"} /> : <BrandMark />}{ownerName ? <span className="min-w-0 wrap-anywhere">{ownerName}</span> : mark ? null : <span data-rer-name>Dial</span>}</>;
  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") { setMenuOpen(false); menuButton.current?.focus(); } };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [menuOpen]);
  return <header className={`pb-header ${step ? "" : "pb-header-simple"}`}>
    {ownerName && profilePath
      ? <a className="pb-brand min-h-11 max-w-full" href={profilePath}>{brand}</a>
      : <Link className="pb-brand min-h-11 max-w-full" to="/" reloadDocument aria-label={ownerName ?? (mark ? "Booking home" : t("Dial home"))}>{brand}</Link>}
    {step ? <nav className="pb-progress" aria-label={t("Booking progress")}>{([ "Choose time", "Your details", "Confirmed" ] as const).map((label, index) => <span key={label} aria-current={step === index + 1 ? "step" : undefined}><b>{index + 1}</b>{t(label)}</span>)}</nav> : null}
    <div className="pb-header-links"><PublicPrivacyLink embedded={embedded}>{t("Privacy notice")}</PublicPrivacyLink>{profilePath ? <a href={profilePath}>{t("View event types")}</a> : null}</div>
    <button ref={menuButton} type="button" className="pb-menu-button" aria-expanded={menuOpen} aria-controls="public-navigation" onClick={() => setMenuOpen((open) => !open)}><span aria-hidden="true">☰</span> {t("Menu")}</button>
    {menuOpen ? <nav className="pb-mobile-menu" id="public-navigation" aria-label={t("Public navigation")}><PublicPrivacyLink embedded={embedded}>{t("Privacy notice")}</PublicPrivacyLink>{profilePath ? <a href={profilePath}>{t("View event types")}</a> : null}</nav> : null}
  </header>;
}

export function PublicFooter({ embedded = false }: { embedded?: boolean }) {
  const { t } = useBookingPresentation();
  return <footer className="pb-footer"><PublicPrivacyLink embedded={embedded}>{t("Your information is private")}</PublicPrivacyLink>{clientMount.deploymentConfig.showPoweredBy ? <a href="https://runeditrun.com">Powered by Dial · runeditrun.com</a> : null}</footer>;
}

export function PublicPrivacyLink({ children, embedded }: PropsWithChildren<{ embedded?: boolean }>) {
  return <a href={clientMount.deploymentConfig.privacyNoticeUrl} target={embedded ? "_blank" : undefined} rel={embedded ? "noreferrer" : undefined}>{children}</a>;
}

export function SessionSidebar({ profile, eventType, compact = false }: { profile: PublicProfile; eventType: PublicEvent; compact?: boolean }) {
  const { t } = useBookingPresentation();
  const quote = profile.socialProof[0];
  return <aside className={`pb-session ${compact ? "pb-session-compact" : ""}`} aria-label={t("Session details")}>
    {eventType.roundRobin ? <div className="pb-session-host"><div><h2>Round-robin booking</h2><p>Your host is assigned when you book.</p></div></div> : <div className="pb-session-host"><HostAvatar name={profile.name} avatarKey={profile.avatarKey} className="pb-avatar" /><div><h2>{profile.name}</h2><p>{profile.title}</p></div></div>}
    {!compact ? <div className="pb-session-body"><div><p className="pb-eyebrow">{t("This session")}</p><h2>{eventType.title}</h2><p>{eventType.description}</p></div><dl><div><Icon name="clock" className="line-icon pb-fact-icon" /><dt>{t("Duration")}</dt><dd>{eventType.durationMinutes} {t("minutes")}</dd></div><div><Icon name="pin" className="line-icon pb-fact-icon" /><dt>{t("Location")}</dt><dd>{eventType.locationLabel}</dd></div></dl>{quote && !eventType.roundRobin ? <blockquote>“{quote.quote}”<cite>— {quote.attribution}</cite></blockquote> : null}</div> : null}
  </aside>;
}
