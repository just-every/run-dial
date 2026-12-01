import { useRouterState } from "@tanstack/react-router";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useHydrated } from "../../../app/use-hydrated";
import { translateBooking, type BookingMessage } from "../../locales/client";
import { bookingLanguage, bookingTimeFormat, defaultBookingPreferences, type BookingPreferences } from "../../locales/client";

const PreferencesContext = createContext(defaultBookingPreferences);

export function useBookingPresentation() {
  const preferences = useContext(PreferencesContext);
  return { preferences, t: (message: BookingMessage) => translateBooking(preferences.language, message) };
}

export function useBookingPreferences(defaults = defaultBookingPreferences) {
  const search = useRouterState({ select: state => state.location.searchStr });
  const [overrides, setOverrides] = useState(() => readOverrides(search));
  useEffect(() => {
    const restore = () => setOverrides(readOverrides(window.location.search));
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const preferences = { language: overrides.language ?? defaults.language, timeFormat: overrides.timeFormat ?? defaults.timeFormat };
  function change(next: Partial<BookingPreferences>) {
    const url = new URL(window.location.href);
    if (next.language) url.searchParams.set("lang", next.language);
    if (next.timeFormat) url.searchParams.set("clock", next.timeFormat);
    window.history.replaceState(window.history.state, "", url);
    setOverrides(readOverrides(url.search));
  }
  return { preferences, change, t: (message: BookingMessage) => translateBooking(preferences.language, message) };
}

function readOverrides(search: string) {
  const params = new URLSearchParams(search);
  return { language: bookingLanguage(params.get("lang")), timeFormat: bookingTimeFormat(params.get("clock")) };
}

export function BookingPresentation({ preferences, children, documentLanguage = true }: { preferences: BookingPreferences; children: ReactNode; documentLanguage?: boolean }) {
  useEffect(() => {
    if (!documentLanguage) return;
    document.documentElement.lang = preferences.language;
  }, [documentLanguage, preferences.language]);
  return <PreferencesContext.Provider value={preferences}>{children}</PreferencesContext.Provider>;
}

export function BookingPreferenceControls({ presentation, disabled }: { presentation: ReturnType<typeof useBookingPreferences>; disabled?: boolean }) {
  const hydrated = useHydrated();
  const { preferences, change, t } = presentation;
  return <div className="pb-booking-preferences">
    <label>{t("Language")}
      <select disabled={!hydrated || disabled} value={preferences.language} onChange={event => change({ language: bookingLanguage(event.target.value) })}>
        <option lang="en" value="en">English</option><option lang="es" value="es">Español</option>
      </select>
    </label>
    <label>{t("Time format")}
      <select disabled={!hydrated || disabled} value={preferences.timeFormat} onChange={event => change({ timeFormat: bookingTimeFormat(event.target.value) })}>
        <option value="12">{t("12-hour")}</option><option value="24">{t("24-hour")}</option>
      </select>
    </label>
  </div>;
}
