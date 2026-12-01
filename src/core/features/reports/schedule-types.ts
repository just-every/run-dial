export const reportCadences = ["weekly", "monthly"] as const;
export type ReportCadence = typeof reportCadences[number];
export type ReportRecipient = { id: string; email: string };
export type ReportSchedule = {
  id: string;
  cadence: ReportCadence;
  eventTypeId: string | null;
  eventTypeTitle: string | null;
  nextOn: string;
  disabledAt: string | null;
  recipients: ReportRecipient[];
};
