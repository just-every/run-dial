import { translateBooking } from "../../locales/client";
import type { ConfirmationLanguage } from "../../locales/client";

export type DetailsQuestion = { key: string; label: string; kind: string; required: boolean; options: Array<{ value: string; label: string }> };
export const questionErrorKey = (key: string) => `question:${key}`;
export function detailsErrors(name: string, email: string, questions: DetailsQuestion[], answers: Record<string, string | string[]>, language: ConfirmationLanguage = "en") {
  const errors: Record<string, string> = {};
  if (!name.trim()) errors.name = translateBooking(language, "Enter your name.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errors.email = translateBooking(language, "Enter a valid email address.");
  for (const question of questions) {
    const value = answers[question.key];
    if (question.kind === "multiple_choice" || question.kind === "checkbox") {
      if (question.required && (!Array.isArray(value) || !value.length)) errors[questionErrorKey(question.key)] = language === "es" ? `Elige al menos una opción para «${question.label}».` : `Choose at least one option for ${question.label}.`;
    } else if (question.required && (typeof value !== "string" || !value.trim())) errors[questionErrorKey(question.key)] = language === "es" ? `Completa «${question.label}».` : `Complete ${question.label}.`;
  }
  return errors;
}
