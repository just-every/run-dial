import { translateBooking } from "../../locales/client";
import type { ConfirmationLanguage } from "../../locales/client";
import { useBookingPresentation } from "./booking-preferences";
import type { PublicLocationOption } from "../../event-types/client";
import { normalizePhoneNumber } from "../../../shared/phone";

export function bookingLocationError(locations: PublicLocationOption[] | undefined, id: string, value: string, language: ConfirmationLanguage = "en"): string | undefined {
  if (!locations) return undefined;
  const location = locations.find(location => location.key === id);
  if (!location) return translateBooking(language, "Choose a meeting location.");
  if (location.input === "phone" && !normalizePhoneNumber(value)) return translateBooking(language, "Enter a valid US or international phone number.");
  if (location.input === "place" && !value.trim()) return translateBooking(language, "Enter the meeting location.");
  return undefined;
}
export function BookingLocation({ locations, id, value, onChoose, onInput, error }: { locations?: PublicLocationOption[]; id: string; value: string; onChoose(id: string): void; onInput(value: string): void; error?: string }) {
  const { t } = useBookingPresentation();
  if (!locations?.length) return null;
  const selected = locations.length === 1 ? locations[0] : locations.find(location => location.key === id);
  return <>{locations.length === 1 ? <div><span className="pb-label-text">{t("Meeting location")}</span><p>{locations[0].label}</p></div> : <label><span className="pb-label-text">{t("Meeting location")}<span aria-hidden="true"> *</span></span><select className="self-start" aria-label={t("Meeting location")} required value={id} onChange={event => onChoose(event.target.value)} aria-invalid={Boolean(error)} aria-describedby={error ? "booking-location-error" : undefined}><option value="" disabled>{t("Choose a location")}</option>{locations.map(location => <option key={location.key} value={location.key}>{location.label}</option>)}</select></label>}{selected?.input ? <label><span className="pb-label-text">{selected.prompt || (selected.input === "phone" ? t("Phone number the host should call") : t("Where should we meet?"))}<span aria-hidden="true"> *</span></span><input aria-label={selected.input === "phone" ? t("Phone number the host should call") : selected.prompt || t("Where should we meet?")} type={selected.input === "phone" ? "tel" : "text"} autoComplete={selected.input === "phone" ? "tel" : "off"} required maxLength={1000} value={value} onChange={event => onInput(event.target.value)} aria-invalid={Boolean(error)} aria-describedby={error ? "booking-location-error" : undefined} /></label> : null}{error ? <p className="pb-field-error" id="booking-location-error">{error}</p> : null}</>;
}
