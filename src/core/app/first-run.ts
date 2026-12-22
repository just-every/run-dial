// Dial's first-run hook: the company an installing agent gave `rer setup` (src/first-run.json "content",
// written from the answers file's "company") becomes the public booking page: the host profile (the
// company's name, zone and introduction), "Your hours" from its hours, and one event type per service on
// those hours, published when the install can publish. @runeditrun/rer/modules/first-run runs it once per
// content before the Worker serves, never in a demo, and a failure fails that request.
// Every write is the installer's and leaves what the owner already set: the profile only while there is
// none, Your hours only while there are none, and services only while every event type is one of them.
// An event stays a draft only for what the owner connects (transactional mail, a destination calendar);
// /setup and Event types name that step. Copying the first link and finishing setup stay the owner's.
import { z } from "zod";
import type { AppBindings } from "./bindings";
import { createServices } from "./services";
import { parseRuntimeEnvironment } from "../shared/runtime-env";
import { localRuntimeBindings } from "../shared/local-runtime-bindings";
import { createId, nowIso } from "../shared/ids";
import { businessCountrySchema, numberCountry, phoneReading } from "../shared/phone";
import { profileSchema } from "../features/host-profile/routes";
import { defaultEventTypeInput } from "../features/event-types/defaults";
import { eventTypeCreationSchema, recurringAvailabilitySchema } from "../features/event-types/event-input";

const weekday = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 } as const;
const ranges = z.union([z.string(), z.array(z.string()), z.null()]);
const contentSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  timeZone: z.string(),
  country: businessCountrySchema.optional(),
  about: z.string().trim().max(2000).optional(),
  address: z.string().trim().max(1000).optional(),
  phone: z.string().trim().max(1000).optional(),
  offers: z.array(z.object({ name: z.string().trim().min(1).max(160), minutes: z.number().int().min(5).max(480).optional(), description: z.string().trim().max(4000).optional() })).min(1).max(25),
  people: z.array(z.object({ name: z.string().trim().min(1), role: z.string().trim().optional() })).optional(),
  hours: z.object(Object.fromEntries(Object.keys(weekday).map(day => [day, ranges.optional()])) as Record<keyof typeof weekday, z.ZodOptional<typeof ranges>>),
});

const minute = (clock: string) => { const [h, m] = clock.split(":").map(Number); return h * 60 + m; };
function windows(hours: z.infer<typeof contentSchema>["hours"]) {
  return recurringAvailabilitySchema.parse(Object.entries(hours).flatMap(([day, value]) => (value == null || value === "closed" ? [] : Array.isArray(value) ? value : [value])
    .map(range => { const [start, end] = range.split("-"); return { weekday: weekday[day as keyof typeof weekday], startMinute: minute(start), endMinute: minute(end) }; })));
}
const slug = (text: string, fallback: string) => text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/, "") || fallback;
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** Where the booking takes place: at the company's address, on its phone, or the host calls the invitee. */
function location(content: z.infer<typeof contentSchema>) {
  if (content.address) return { locationType: "in_person" as const, locationLabel: "In person", locationValue: content.address };
  if (content.phone) return { locationType: "phone" as const, locationLabel: "Phone call", locationValue: content.phone };
  return { locationType: "invitee_phone" as const, locationLabel: "Phone call", locationValue: "" };
}

/** Where the time zone names no one country, the company's own number does when it starts with + and a country code. */
function phoneCountry(content: z.infer<typeof contentSchema>) {
  return phoneReading({ timezone: content.timeZone }).from === "timezone" ? undefined : numberCountry(content.phone ?? "");
}

/** Publication waits only on what the owner connects; anything else missing is this hook's fault. */
const ownersStep = new Set(["transactional_mail", "destination_calendar"]);

export async function applyFirstRun(given: AppBindings, raw: Record<string, unknown>) {
  const parsed = contentSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`src/first-run.json content: ${parsed.error.issues.map(issue => `${issue.path.join(".") || "content"} ${issue.message}`).join("; ")}`);
  // A booking page needs a name to publish under; without one the owner's /setup starts from nothing, as before.
  if (!parsed.data.name) return;
  const content = { ...parsed.data, name: parsed.data.name }, env = localRuntimeBindings(given);
  const services = createServices(env.DB, parseRuntimeEnvironment(env as unknown as Record<string, unknown>), env.ASSETS);

  if (!await services.hostProfile.getProfile()) {
    const people = (content.people ?? []).map(person => person.role ? `${person.name}, ${person.role}` : person.name).join(" · ");
    await services.hostProfile.saveProfile(profileSchema.parse({
      handle: slug(content.name, "book"), name: content.name, title: (people || "Book a time").slice(0, 180),
      biography: content.about || `Book a time with ${content.name}.`, timezone: content.timeZone, country: content.country ?? phoneCountry(content), focusAreas: [], socialProof: [],
    }));
  }

  const hours = windows(content.hours);
  if (!hours.length) throw new Error("src/first-run.json content: hours has no open window");
  const now = nowIso();
  await env.DB.prepare("INSERT INTO availability_schedules (id,name,windows_json,block_us_holidays,reopened_holidays_json,time_off_json,is_default,created_at,updated_at) SELECT ?,'Your hours',?,0,'[]','[]',1,?,? WHERE NOT EXISTS (SELECT 1 FROM availability_schedules WHERE is_default=1)")
    .bind(createId(), JSON.stringify(hours), now, now).run();

  const offers = content.offers.map(offer => ({ offer, slug: slug(offer.name, "appointment") }));
  const existing = await services.eventTypes.listEventTypes();
  if (existing.some(event => !offers.some(item => item.slug === event.slug))) return;
  for (const { offer, slug: eventSlug } of offers) {
    if (existing.some(event => event.slug === eventSlug)) continue;
    await services.eventTypes.createEventType(eventTypeCreationSchema.parse({
      ...defaultEventTypeInput(), slug: eventSlug, title: offer.name, ...location(content),
      description: offer.description || `${offer.name} with ${content.name}.`,
      durationMinutes: offer.minutes ?? 30, durationOptionsMinutes: [offer.minutes ?? 30], hours: { uses: "yours" },
    }));
  }
  const drafts = (await services.eventTypes.listEventTypes()).filter(event => event.status === "draft" && offers.some(item => item.slug === event.slug));
  for (const event of drafts) {
    const result = await services.eventTypes.publishEventType(event.id);
    if (result.kind === "published") continue;
    const missing = "readiness" in result && result.readiness ? result.readiness.missing : [result.kind];
    if (missing.some(code => !ownersStep.has(code))) throw new Error(`First-run event ${event.slug} was not published: ${missing.join(", ")}`);
    console.warn(`First-run event ${event.slug} stays a draft until the owner connects: ${missing.join(", ")} (${plural(drafts.length, "event")} waiting)`);
  }
}
