import { EventConfirmationLanguages } from "../features/locales";
import { MailBrandReader } from "../features/delivery/mail-brand";
import { TeamsRepository } from "../features/teams";
import { SharedPagesRepository } from "../features/shared-pages/repository";
import { SharedPagesService } from "../features/shared-pages/service";
import { RoutingRepository } from "../features/routing";
import { WebhookSubscriptions } from "../features/webhooks/subscriptions";
import { WebhookDelivery } from "../features/webhooks/delivery";
import { SalesConnection } from "../features/sales-connection";
import { AnalyticsSettings, AnalyticsDelivery } from "../features/analytics";
import type { OperatorNotificationCommand } from "../platform/operator-notification-boundary";
import { PollsService } from "../features/polls";
import { ClientsRepository, RememberedDetails } from "../features/clients";
import { NoticeDestinations, NoticeDelivery, NoticeErasure } from '../features/workspace-notices';
import { InvitationManageService } from "../features/bookings/invitation-manage";
import { BookingLinksRepository } from "../features/booking-links/repository";
import { BookingLinksService } from "../features/booking-links/service";
import { EventCorrespondenceRepository } from "../features/event-types/correspondence-repository";
import { EventBookingPolicyRepository } from "../features/event-types/booking-policy-repository";
import { ProcessorRequestsRepository } from "../features/erasure";
import { PersonErasure } from "../features/erasure/person";
import { NamedSchedules } from "../features/availability/named-schedules";
import { YourHours } from "../features/availability/your-hours";
import { BookingLimits } from "../features/availability/booking-limits";
import { createCustomFields } from "./mount.server";
import { MoveInService, eraseImportedBooking } from "../features/move-in";
import type { SessionRecord } from "../features/operators";
import { installPublicOrigin } from "../shared/public-origin";
import { SwitchOverService } from "../features/move-in/switch-over";
import { HostSetupRepository } from "../features/host-setup/repository";
import { HostSetupService } from "../features/host-setup/service";
import { OperatorManagementRepository } from "../features/operators/management-repository";
import { DeliveryRecovery } from "../features/delivery";
import { ErasureRepository } from "../features/erasure";
import type { CalendarAdapter } from "../platform/calendar";
import type { MailSender } from "../platform/mail";
import type { CalendarExternalChangeHandler, ConnectionWatchObservers } from "../features/calendar-connection";
import { AvailabilityRepository, AvailabilityService } from "../features/availability";
import { AvailabilityRequestsRepository, AvailabilityRequestsService } from "../features/availability-requests";
import { BookingsRepository, BookingsService, CalendarDeletionProbesRepository } from "../features/bookings";
import { CalendarConnectionRepository, CalendarConnectionService } from "../features/calendar-connection";
import { DeliveryRepository, DeliveryPreferencesRepository, ProviderDeliveryService } from "../features/delivery";
import { EmbedsRepository, EmbedsService } from "../features/embeds";
import { EventTypesRepository, EventTypesService } from "../features/event-types";
import { HostProfileRepository } from "../features/host-profile/repository";
import { HostProfileService } from "../features/host-profile/service";
import { PeopleRepository } from "../features/host-profile/people";
import { AvatarStorage } from "../features/host-profile/avatar-storage";
import { BrandFiles } from "../features/site-look/brand-files";
import { SiteLookRepository } from "../features/site-look/repository";
import { SiteLookService } from "../features/site-look/service";
import { OperatorsService } from "../features/operators";
import { PaymentsService } from "../features/payments";
import { ReportFactsRepository, ReportsService } from "../features/reports";
import { LetterStops, PublicAbuseRepository } from "../features/public-abuse";
import { relayStops } from "../features/public-abuse/company-stops";
import { createSpaSurface } from "../platform/assets/spa-surface";
import { SendGridWebhookReceiver } from "../features/delivery/sendgrid-webhook";
import { ResendMailSender } from "../platform/mail/resend";
import { suppressesMail } from "../platform/mail/development";
import { BaseMailSender, mailConfiguration } from "../platform/mail/base-mail";
import type { RuntimeEnvironment } from "../shared/runtime-env";

export function createServices(binding: D1Database, runtime: RuntimeEnvironment, assets: Fetcher, adapters: { operatorNotifications?: OperatorNotificationCommand; files?: R2Bucket; calendar?: CalendarAdapter; mail?: MailSender; authMail?: import("../../../modules/operator-auth/index.mjs").MailSender; calendarChanges?: CalendarExternalChangeHandler; connectionWatch?: ConnectionWatchObservers; paymentsClock?:()=>Promise<Date>; paymentsTransport?: typeof fetch; webhookTransport?: typeof fetch } = {}) {
  // Services keep their transport as a member; the Workers runtime refuses a bare `fetch` called that way.
  const runtimeFetch: typeof fetch = (input, init) => fetch(input, init);
  const webhookTransport = adapters.webhookTransport ?? runtimeFetch, paymentsTransport = adapters.paymentsTransport ?? runtimeFetch;
  const noticeTransport=paymentsTransport;
  const analytics={settings:new AnalyticsSettings(binding,runtime.SESSION_SECRET),delivery:new AnalyticsDelivery(binding,runtime.SESSION_SECRET,paymentsTransport)};
  const notices={destinations:new NoticeDestinations(binding,runtime,noticeTransport),delivery:new NoticeDelivery(binding,runtime,noticeTransport),erasure:new NoticeErasure(binding,runtime,noticeTransport)};
  const hostProfile = new HostProfileService(new HostProfileRepository(binding), new PeopleRepository(binding));
  const calendar = new CalendarConnectionService(new CalendarConnectionRepository(binding), runtime, adapters.calendar);
  const mailConfig = mailConfiguration(runtime);
  const mail = adapters.mail ?? ((suppressesMail(runtime) || mailConfig.provider === "sendgrid" || mailConfig.provider === "rer" || mailConfig.provider === "development" || mailConfig.provider === "none") ? new BaseMailSender(binding, runtime)
    : new ResendMailSender(mailConfig.apiKey && mailConfig.from && (runtime.MAIL_PROVIDER === "resend" ? runtime.MAIL_WEBHOOK_KEY : runtime.RESEND_WEBHOOK_SECRET) ? { apiKey: mailConfig.apiKey, fromEmail: mailConfig.from } : undefined));
  const letterStops = new LetterStops(binding, runtime.SESSION_SECRET, suppressesMail(runtime) ? undefined : relayStops(runtime));
  // Injected provider adapters can accept mail on loopback. Only a development adapter uses the local sink.
  const mailSuppressed = suppressesMail(runtime) && (!adapters.mail || mailConfig.provider === "development");
  const deliveryRepository = new DeliveryRepository(binding, mailConfig.provider, Boolean(runtime.MAIL_PROVIDER ? runtime.MAIL_WEBHOOK_KEY : runtime.RESEND_WEBHOOK_SECRET), mailSuppressed);
  const eventTypes = new EventTypesService(new EventTypesRepository(binding), hostProfile, { calendar, mail, recorded: { calendar: () => calendar.connectionHealth(), mail: () => deliveryRepository.mailHealth() } });
  const bookingLinks = new BookingLinksService(new BookingLinksRepository(binding), eventTypes, runtime.SESSION_SECRET);
  const availability = new AvailabilityService(new AvailabilityRepository(binding), hostProfile, eventTypes, calendar, bookingLinks);
  const bookingsRepository = new BookingsRepository(binding);
  const payments = new PaymentsService(binding, runtime, new ProcessorRequestsRepository(binding), paymentsTransport, adapters.paymentsClock);
  payments.setConversion((claim, payment, approval) => bookingsRepository.claim(claim, payment, approval));
  const confirmationLanguages = new EventConfirmationLanguages(binding);
  const bookings = new BookingsService(bookingsRepository, availability, hostProfile, eventTypes, runtime, {
    probes: new CalendarDeletionProbesRepository(binding), inspect: (input) => calendar.inspectManagedEvent(input),
  }, confirmationLanguages, bookingLinks, payments);
  calendar.setExternalChangeHandler(adapters.calendarChanges ?? bookings);
  if (adapters.connectionWatch) calendar.setWatchObservers(adapters.connectionWatch);
  const authMail = adapters.authMail ?? (adapters.mail ? { async send(message: import("../../../modules/operator-auth/index.mjs").MailMessage) {
    const result = await adapters.mail!.send({ to: message.to[0], subject: message.subject, text: message.text, ...(message.html ? { html: message.html } : {}), idempotencyKey: message.deliveryId });
    return { status: "accepted" as const, provider: "edition", providerMessageId: result.providerMessageId };
  } } : undefined);
  const operators = new OperatorsService(binding, runtime, authMail);
  return {
    confirmationLanguages,
    polls: new PollsService(binding,runtime.SESSION_SECRET,runtime.APP_URL,availability,bookingLinks),
    clients: new ClientsRepository(binding),
    rememberedDetails: new RememberedDetails(binding,runtime.SESSION_SECRET,runtime.APP_URL,bookings),
    notices,
    teams: new TeamsRepository(binding),
    sharedPages: new SharedPagesService(new SharedPagesRepository(binding), eventTypes, hostProfile, availability, bookings, payments),
    routing: new RoutingRepository(binding),
    webhooks: { subscriptions: new WebhookSubscriptions(binding, runtime.SESSION_SECRET, webhookTransport), delivery: new WebhookDelivery(binding, runtime.SESSION_SECRET, webhookTransport) },
    sales: new SalesConnection(binding, runtime.SESSION_SECRET, webhookTransport, installPublicOrigin(runtime.APP_URL)),
    analytics,
    invitationManage: new InvitationManageService(binding, runtime),
    correspondence: new EventCorrespondenceRepository(binding),
    bookingPolicies: new EventBookingPolicyRepository(binding),
    namedSchedules: new NamedSchedules(binding),
    yourHours: new YourHours(binding),
    bookingLimits: new BookingLimits(binding),
    customFields: createCustomFields(binding),
    moveIn: new MoveInService(binding, runtime.SESSION_SECRET, installPublicOrigin(runtime.APP_URL), hostProfile.people),
    switchOver: new SwitchOverService(binding, eventTypes, hostProfile, installPublicOrigin(runtime.APP_URL)),
    eraseImportedBooking: (id: string, session: SessionRecord) => eraseImportedBooking(binding, id, session, runtime.SESSION_SECRET),
    erasure: new ErasureRepository(binding, runtime.SESSION_SECRET, id => payments.processorErasure.detachBooking(id, () => payments.money.detachSavedCard(id))),
    personErasure: new PersonErasure(binding, runtime.SESSION_SECRET, {prepare:async(email,id,actor)=>{await payments.processorErasure.prepare(email,id,actor);await notices.erasure.prepare(email,id);},retry:async id=>{await payments.processorErasure.retry(id);await notices.erasure.retry(id);}}),
    deliveryRecovery: new DeliveryRecovery(binding),
    deliveryPreferences: new DeliveryPreferencesRepository(binding),
    operatorManagement: new OperatorManagementRepository(binding, operators, runtime.SESSION_SECRET),
    operators,
    publicAbuse: new PublicAbuseRepository(binding),
    letterStops,
    avatarStorage: new AvatarStorage(new HostProfileRepository(binding), adapters.files),
    siteLook: new SiteLookService(new SiteLookRepository(binding), new BrandFiles(adapters.files)),
    hostProfile,
    hostSetup: new HostSetupService(new HostSetupRepository(binding), hostProfile, eventTypes, installPublicOrigin(runtime.APP_URL)),
    eventTypes,
    bookingLinks,
    calendar,
    mail,
    sendgridWebhook: new SendGridWebhookReceiver(binding, runtime.MAIL_WEBHOOK_KEY),
    delivery: new ProviderDeliveryService(deliveryRepository, calendar, mail, runtime.MAIL_PROVIDER === "resend" ? runtime.MAIL_WEBHOOK_KEY : runtime.RESEND_WEBHOOK_SECRET, runtime.SESSION_SECRET, runtime, notices.delivery, adapters.operatorNotifications, analytics.delivery, new MailBrandReader(binding, runtime.APP_URL), letterStops,
      async id => payments.money.bookingMoney(id, await payments.bookingPayment(id)), id => payments.entitlements.fate(id)),
    availability,
    bookings,
    payments,
    reports: new ReportsService(new ReportFactsRepository(binding), hostProfile, payments.currency),
    availabilityRequests: new AvailabilityRequestsService(new AvailabilityRequestsRepository(binding), eventTypes, hostProfile, runtime),
    embeds: new EmbedsService(new EmbedsRepository(binding), eventTypes, hostProfile),
    spaSurface: createSpaSurface(assets),
  };
}

export type AppServices = ReturnType<typeof createServices>;
