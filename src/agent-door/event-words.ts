import type { AppServices } from "../core/app/services";
import { offeredLocations } from "../core/features/event-types";
import type { EventTypeRecord } from "../core/features/event-types/repository";
import { formatMoney } from "../core/shared/currency";
import { priceForDuration } from "../core/shared/event-price";
import { weekWords } from "./hours-words";

/** What a client would see and pay on an event's page, for whoever is asked to put it up. */
export async function offerWords({ payments, hostProfile }: AppServices, event: EventTypeRecord) {
  const [price, profile] = await Promise.all([payments.eventPrice(event.id), hostProfile.getProfile(event)]);
  const lengths = event.durationOptionsMinutes ?? [event.durationMinutes], amounts = lengths.map(minutes => priceForDuration(price, minutes));
  const words = (cents: number | undefined) => cents === undefined ? "free" : formatMoney(cents, price.currency);
  return [
    ...(profile ? [`With: ${profile.name}`] : []),
    `Length: ${lengths.join(", ")} minutes`,
    `Price: ${new Set(amounts).size === 1 ? words(amounts[0]) : lengths.map((minutes, index) => `${minutes} minutes ${words(amounts[index])}`).join(", ")}`,
    weekWords(event.availability),
    `Place: ${offeredLocations(event).map(({ label }) => label).join(", ")}`,
    `Page: /book/${event.person?.handle ?? profile?.handle}/${event.slug}`,
  ];
}
