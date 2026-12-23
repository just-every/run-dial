/** Whether Dial takes a booking under this address: the confirmation and its private link go there. Online booking always
 * asks for one. The desk or an agent can book a client without one (no-address.ts). */
export const isInviteeEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) && email.length <= 320;
