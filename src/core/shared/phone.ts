import { getExampleNumber, isSupportedCountry, parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/min";
import examples from "libphonenumber-js/mobile/examples";
import { z } from "zod";
import { timezoneCountry } from "./timezone-countries";

/** How a business's local phone numbers are read: by which country, and what said so. */
export type PhoneReading = { country: CountryCode | null; from: "profile" | "timezone" | "default" | null; example: string };
const internationalExample = "+44 7400 123456";
export const businessCountrySchema = z.string().trim().toUpperCase().refine(value => isSupportedCountry(value), "Use a two-letter country code such as AU, DE or US.");

/** The country the owner set, else the one country of the host's time zone. A zone that several countries share
 * names none, so only numbers with their country code are read. A zone of no country (UTC) keeps the US reading. */
export function phoneReading(profile: { country?: string | null; timezone: string }): PhoneReading {
  if (profile.country && isSupportedCountry(profile.country)) return reading(profile.country, "profile");
  const zone = timezoneCountry(profile.timezone);
  if (zone === "several") return { country: null, from: null, example: internationalExample };
  return zone && isSupportedCountry(zone) ? reading(zone, "timezone") : reading("US", "default");
}
function reading(country: CountryCode, from: PhoneReading["from"]): PhoneReading {
  return { country, from, example: getExampleNumber(country, examples)?.formatNational() ?? internationalExample };
}

/** A local number of the business's country and the same number with its country code share one stored E.164 form. */
export function normalizePhoneNumber(value: string, { country }: Pick<PhoneReading, "country">): string | undefined {
  const phone = parsePhoneNumberFromString(value.trim(), { ...(country ? { defaultCountry: country } : {}), extract: false });
  return phone?.isValid() && !phone.ext ? phone.number : undefined;
}

/** The country of a number written with + and its country code; a local number names none. */
export function numberCountry(value: string): CountryCode | undefined {
  const phone = parsePhoneNumberFromString(value.trim(), { extract: false });
  return phone?.isValid() ? phone.country : undefined;
}

export function phoneInstruction({ country, example }: PhoneReading) {
  return country ? `enter a phone number such as ${example}, or one starting with + and the country code.`
    : `enter the phone number starting with + and its country code, such as ${example}.`;
}
