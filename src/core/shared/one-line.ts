import { z } from "zod";

/** Text that mail, calendars and the owner's pages print on one line. A line break or another control character in it
 * becomes a space, so it can never pass for a line of its own. */
export const onOneLine = (value: string) => value.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim();
export const oneLine = () => z.string().overwrite(onOneLine);
/** A name that somebody types for a person, or for something they are sold. */
export const personName = (most = 160) => oneLine().min(1).max(most);
/** The optional reason beside a cancelled, moved or declined visit. */
export const changeReason = () => oneLine().max(500).optional();
