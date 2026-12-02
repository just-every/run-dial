import { z } from "zod";
import { scheduleWindowsSchema } from "../features/availability/schedule-input";
import { ianaTimeZoneSchema, isCanonicalIanaTimeZone } from "../shared/scheduling";
import { normalizePhoneNumber } from "../shared/phone";

const weekdays = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const clockRange = /^(?:[01]\d|2[0-3]):[0-5]\d-(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/;
const hoursRange = z.string().regex(clockRange)
  .refine(range => range.slice(0, 5) < range.slice(6), "A window must end after it starts.");
const text = (max: number) => z.string().trim().min(1).max(max);
const answersSchema = z.object({
  name: text(120),
  about: text(500).optional(),
  timeZone: z.string().transform((zone, context) => {
    if (isCanonicalIanaTimeZone(zone)) return zone;
    try { return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone; }
    catch { context.addIssue({ code: "custom", message: "Use an IANA timezone." }); return z.NEVER; }
  }).pipe(ianaTimeZoneSchema),
  address: text(300).optional(),
  phone: text(40).optional(),
  offers: z.array(z.object({
    name: text(160),
    description: z.string().trim().max(4000).optional(),
    minutes: z.number().int().min(5).max(480).optional(),
    price: z.number().nonnegative().optional(),
  })).max(50).default([]),
  hours: z.partialRecord(z.enum(weekdays), z.array(hoursRange)).optional(),
});

function slug(text: string, unnamed: string) {
  return text.normalize("NFKD").replace(/\p{Mark}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").slice(0, 72).replace(/^-|-$/g, "") || unnamed;
}

function weeklyWindows(hours: z.infer<typeof answersSchema>["hours"]) {
  return scheduleWindowsSchema.parse(weekdays.flatMap((day, weekday) => {
    const ranges = (hours?.[day] ?? []).map(range => {
      const [start, end] = range.split("-");
      const [startHour, startMinute] = start.split(":").map(Number);
      const [endHour, endMinute] = end.split(":").map(Number);
      return { weekday, startMinute: startHour * 60 + startMinute, endMinute: endHour * 60 + endMinute };
    }).sort((left, right) => left.startMinute - right.startMinute);
    const windows: typeof ranges = [];
    for (const range of ranges) {
      const previous = windows.at(-1);
      if (previous && range.startMinute < previous.endMinute) {
        previous.endMinute = Math.max(previous.endMinute, range.endMinute);
      } else windows.push(range);
    }
    return windows;
  }));
}

export function firstContentInput(content: Record<string, unknown>) {
  const company = answersSchema.parse(content);
  const { name, about, timeZone, address, phone, offers, hours } = company;
  const windows = weeklyWindows(hours);
  const number = phone && normalizePhoneNumber(phone);
  const location = address ? { type: "in_person", label: "In person", value: address }
    : number ? { type: "phone", label: "Phone call", value: number }
    : { type: "custom", label: "Location to be arranged", value: "Arrange the location with your host." };
  const slugs = new Set<string>();
  const events = offers.map(offer => {
    const base = slug(offer.name, "appointment");
    let eventSlug = base;
    for (let suffix = 2; slugs.has(eventSlug); suffix++) eventSlug = `${base}-${suffix}`;
    slugs.add(eventSlug);
    const duration = offer.minutes ?? 30;
    const priced = Boolean(offer.price);
    const description = offer.description || `Schedule ${offer.name} with ${name}.`;
    return {
      slug: eventSlug, title: offer.name, duration,
      description: priced ? `Ask the host about pricing and payment. ${description}`.slice(0, 4000) : description,
      requestOnly: priced || location.type === "custom" || !windows.some(window => window.endMinute - window.startMinute >= duration),
    };
  });
  return {
    profile: { handle: slug(name, "appointments"), name, biography: about ?? `Book an appointment with ${name}.`, timezone: timeZone },
    windows, hasHours: hours !== undefined, location, events,
  };
}
