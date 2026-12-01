export const bookingLanguages = ["en", "es"] as const;
export const bookingTimeFormats = ["12", "24"] as const;

export type ConfirmationLanguage = typeof bookingLanguages[number];
export type BookingTimeFormat = typeof bookingTimeFormats[number];
export type BookingPreferences = { language: ConfirmationLanguage; timeFormat: BookingTimeFormat };

export const defaultBookingPreferences: BookingPreferences = { language: "en", timeFormat: "12" };

export const bookingLanguage = (value: unknown) => bookingLanguages.find(language => language === value);
export const bookingTimeFormat = (value: unknown) => bookingTimeFormats.find(format => format === value);
export const bookingLocale = (language: ConfirmationLanguage) => language === "es" ? "es-US" : "en-US";
