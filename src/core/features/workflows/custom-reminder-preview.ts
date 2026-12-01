import type { AppServices } from "../../app/services";
import { formatTimeRange } from "../delivery";
import { renderCustomReminder, type CustomReminderInput } from "../../shared/custom-reminder";

const previewManageLink = "[Booking management link]";

export async function previewCustomReminder(services: AppServices, eventId: string, settings: CustomReminderInput) {
  const event = await services.eventTypes.getEventType(eventId);
  if (!event) return undefined;

  const data = await services.customReminders.latestCorrespondence(eventId);
  if (data) return {
    source: "booking" as const,
    ...renderCustomReminder(settings, { ...data.values, "manage link": previewManageLink }),
  };

  const [host, policy] = await Promise.all([services.hostProfile.getProfile(), services.bookingPolicies.read(eventId)]);
  const start = Date.now() + 86400_000;
  const end = start + event.durationMinutes * 60_000;
  const zone = policy?.lockedTimezone ?? host?.timezone ?? "UTC";
  return {
    source: "example" as const,
    ...renderCustomReminder(settings, {
      "invitee full name": "Taylor Morgan",
      "invitee first name": "Taylor",
      "host name": host?.name ?? "Host",
      "event name": event.title,
      "date and time": formatTimeRange(new Date(start).toISOString(), new Date(end).toISOString(), zone, Boolean(policy?.lockedTimezone)),
      duration: `${event.durationMinutes} minutes`,
      location: event.locationLabel,
      "manage link": previewManageLink,
      message: "",
      answers: {},
    }),
  };
}
export type CustomReminderPreview = NonNullable<Awaited<ReturnType<typeof previewCustomReminder>>>;
