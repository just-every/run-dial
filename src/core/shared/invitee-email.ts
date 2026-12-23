/** Whether Dial takes a booking under this address. A booking always has one: the confirmation and its private link go there. */
export const isInviteeEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) && email.length <= 320;
