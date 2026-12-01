import { defaultCorrespondenceConfig } from "../../shared/correspondence";
import { nextEventTimestampSql } from "../../shared/event-revision";
import { createId } from "../../shared/ids";
import { EventCorrespondenceRepository } from "../event-types";
import { redirectConfigIssue, type PostBookingRedirect } from "../event-types";
import type { EventQuestionInput, EventTypeRecord } from "../event-types";
import type { ManagedTemplateField } from "../../shared/managed-template-fields";
import { sameManagedQuestions } from "./managed-template-locks";
import { ManagedTemplateError } from "./managed-template-errors";

const questionCopiesSql = `SELECT e.id FROM managed_event_templates t
 JOIN json_each(t.locked_fields_json) field ON field.value='questions'
 JOIN managed_event_copies c ON c.template_id=t.id JOIN event_types e ON e.id=c.id
 WHERE t.source_event_type_id=?`;

export async function prepareManagedQuestionWrite(db: D1Database, current: EventTypeRecord, questions: EventQuestionInput[], timestamp: string, locks: ManagedTemplateField[]) {
  const changed = !sameManagedQuestions(current.questions, questions);
  if (locks.includes("questions")) {
    const revision = db.prepare(`INSERT INTO managed_event_assertions(value)
      SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM event_types WHERE id=? AND updated_at=?)`).bind(current.id, current.updatedAt);
    return { replace: false, before: [revision], after: [] };
  }
  if (!changed) return { replace: false, before: [], after: [] };
  const { results: copies } = await db.prepare(`SELECT e.id,e.updated_at AS revision, e.post_booking_redirect_json AS redirect,
    p.templates_json AS correspondence FROM event_types e LEFT JOIN event_correspondence p ON p.event_type_id=e.id
    WHERE e.id IN (${questionCopiesSql})`).bind(current.id).all<{ id: string; revision: string; redirect: string | null; correspondence: string | null }>();
  const correspondence = new EventCorrespondenceRepository(db);
  for (const copy of copies) {
    const config: unknown = copy.correspondence ? JSON.parse(copy.correspondence) : defaultCorrespondenceConfig();
    const redirect = copy.redirect ? JSON.parse(copy.redirect) as PostBookingRedirect : null;
    if (!correspondence.validateQuestions(config, questions).success || redirectConfigIssue(redirect, questions)) {
      throw new ManagedTemplateError("managed_template_question_in_use", "questions");
    }
  }
  // Check the copy revisions and membership inside the source write transaction.
  // This also catches a first distribution between planning and committing.
  const revisions = JSON.stringify(Object.fromEntries(copies.map(copy => [copy.id, copy.revision])));
  const witness = db.prepare(`INSERT INTO managed_event_assertions(value)
    SELECT 0 WHERE EXISTS (
      SELECT e.id,e.updated_at FROM event_types e WHERE e.id IN (${questionCopiesSql})
      EXCEPT SELECT key,value FROM json_each(?)
    )`).bind(current.id, revisions);
  if (!copies.length) return { replace: true, before: [witness], after: [] };

  return { replace: true, before: [witness], after: [
    db.prepare(`DELETE FROM event_questions WHERE event_type_id IN (${questionCopiesSql})`).bind(current.id),
    // Preserve the answer keys while allocating a different ULID for each copy's row.
    db.prepare(`INSERT INTO event_questions (id,event_type_id,public_key,position,kind,label,required,private,options_json,created_at,updated_at)
      SELECT ? || hex(randomblob(8)),target.id,COALESCE(q.public_key,'q_' || q.id),q.position,q.kind,q.label,q.required,q.private,q.options_json,?,?
      FROM event_questions q CROSS JOIN (${questionCopiesSql}) target WHERE q.event_type_id=?`)
      .bind(createId().slice(0, 10), timestamp, timestamp, current.id, current.id),
    db.prepare(`UPDATE event_types SET updated_at=${nextEventTimestampSql} WHERE id IN (${questionCopiesSql})`).bind(timestamp, current.id),
  ] };
}
