/** One refused booking field: its request path, and what to enter instead. Never carries the refused value. */
export type FieldIssue = { field: string; message: string };
export const issueText = (issues: FieldIssue[]) => issues.map(issue => issue.message).join(" ");
