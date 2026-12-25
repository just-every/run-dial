import type { AppServices } from "../core/app/services";
import { offeredLocations } from "../core/features/event-types";
import type { EventTypeRecord } from "../core/features/event-types/repository";
import { correspondenceTemplateKeys, defaultRequestRouting, type CorrespondenceConfig } from "../core/shared/correspondence";
import { formatMoney, moneyIn, type Currency } from "../core/shared/currency";
import { priceForDuration } from "../core/shared/event-price";
import type { PaymentTerms } from "../core/shared/payment-terms";
import { weekWords } from "./hours-words";

function termsWords({ deposit, balanceDueHours, freeWindowHours, lateCancelFeeCents, noShowFeeCents, currency }: PaymentTerms) {
  const shown = moneyIn(currency);
  return [
    ...(deposit.kind === "none" ? [] : [`Deposit: ${deposit.kind === "fixed" ? shown(deposit.amountCents) : `${deposit.percent}%`}, the rest ${balanceDueHours} hours before the visit`]),
    ...(freeWindowHours === null ? [] : [`Free cancellation: until ${freeWindowHours} hours before the visit`]),
    ...(lateCancelFeeCents ? [`Late cancellation fee: ${shown(lateCancelFeeCents)}`] : []),
    ...(noShowFeeCents ? [`No-show fee: ${shown(noShowFeeCents)}`] : []),
  ];
}

const productWords = ({ kind, name, sessions, amountCents, currency, validityDays }: { kind: string; name: string; sessions: number; amountCents: number; currency: Currency; validityDays: number }) =>
  `Sells a ${kind}: ${name}, ${kind === "gift" ? "" : `${sessions} sessions for `}${formatMoney(amountCents, currency)}, valid ${validityDays} days`;

/** The place's label, and the site a link opens. */
function placeWords({ label, value }: { label: string; value: string }) {
  const url = URL.canParse(value) ? new URL(value) : undefined;
  return url?.host ? `${label} (${url.host})` : label;
}

const ownWords = ({ templates }: CorrespondenceConfig) => correspondenceTemplateKeys.flatMap(key => templates[key] ? [`Own ${key.replace(/[A-Z]/gu, letter => ` ${letter.toLowerCase()}`)}: ${templates[key]}`] : []);

/** An event's mail settings and words, for whoever is asked to have them saved. */
export function correspondenceWords(config: CorrespondenceConfig) {
  const { mode, operatorIds } = config.requestRouting ?? defaultRequestRouting, own = ownWords(config);
  return [
    config.inviteeConfirmationEnabled ? "Each new booking mails the client a confirmation" : "New bookings mail the client no confirmation",
    `Calendar invitations ${config.invitationManageLinkEnabled ? "have" : "leave out"} the client's link to move or cancel`,
    // Every host is what happens unless somebody chose otherwise.
    ...(mode === "host_recipients" ? [] : [`A client's request for another time mails ${mode === "suppressed" ? "nobody" : `${operatorIds.length} selected ${operatorIds.length === 1 ? "person" : "people"}`}`]),
    ...own,
    ...(own.length < correspondenceTemplateKeys.length ? [own.length ? "Everything else: Dial's own words" : "All words: Dial's own"] : []),
  ];
}

/** What a client would see, pay and be sent for an event, for whoever is asked to put it up. An approval runs only while
 * these lines are still true, so whatever a client is bound to or sent belongs here. */
export async function offerWords({ payments, hostProfile, correspondence }: AppServices, event: EventTypeRecord) {
  const [price, profile, terms, products, mail] = await Promise.all([payments.eventPrice(event.id), hostProfile.getProfile(event),
    payments.eventTerms(event.id), payments.entitlements.products(event.id), correspondence.read(event.id)]);
  const redirect = event.postBookingRedirect;
  const lengths = event.durationOptionsMinutes ?? [event.durationMinutes], amounts = lengths.map(minutes => priceForDuration(price, minutes));
  const words = (cents: number | undefined) => cents === undefined ? "free" : formatMoney(cents, price.currency);
  return [
    ...(profile ? [`With: ${profile.name}`] : []),
    `Length: ${lengths.join(", ")} minutes`,
    `Price: ${new Set(amounts).size === 1 ? words(amounts[0]) : lengths.map((minutes, index) => `${minutes} minutes ${words(amounts[index])}`).join(", ")}`,
    ...termsWords(terms),
    ...products.map(productWords),
    weekWords(event.availability),
    `Place: ${offeredLocations(event).map(placeWords).join(", ")}`,
    ...(redirect ? [`After booking, opens ${new URL(redirect.url).host}${redirect.fields.length ? ` and sends it: ${redirect.fields.join(", ")}` : ""}`] : []),
    ...(mail ? ownWords(mail) : []),
    `Page: /book/${event.person?.handle ?? profile?.handle}/${event.slug}`,
  ];
}
