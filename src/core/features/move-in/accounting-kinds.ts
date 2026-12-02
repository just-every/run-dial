export const baseAccountingKinds=['profile','eventTypes','questions','locations','availability','overrides','settings','bookings'] as const;
export const accountingKinds=[...baseAccountingKinds,'memberships','invitations','schedules','eventAvailability','invitees','sourceFields'] as const;
