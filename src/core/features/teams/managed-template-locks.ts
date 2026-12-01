import { eventDurationOptions } from "../../shared/event-duration";
import { offeredLocations } from "../event-types/client";
import type { EventDetailsInput, EventQuestionInput, EventTypeRecord } from "../event-types";
import { ManagedTemplateError } from "./managed-template-errors";
import type { ManagedEvent, ManagedTemplateField } from "../../shared/managed-template-fields";

export async function readManagedEvent(db: D1Database, id: string): Promise<ManagedEvent | null> {
  const row = await db.prepare(`SELECT t.source_event_type_id AS sourceId,t.locked_fields_json AS lockedFieldsJson,
    o.display_name AS hostName FROM managed_event_copies c JOIN managed_event_templates t ON t.id=c.template_id
    JOIN api_hosts h ON h.id=c.host_id LEFT JOIN oa_operators o ON o.id=h.operator_id WHERE c.id=?`)
    .bind(id).first<{ sourceId: string; lockedFieldsJson: string; hostName: string | null }>();
  return row ? { sourceId: row.sourceId, lockedFields: JSON.parse(row.lockedFieldsJson) as ManagedTemplateField[], hostName: row.hostName } : null;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const questionProjection = (questions: EventQuestionInput[]) => questions.map(question => [
  question.key, question.label, question.kind, question.required, question.private ?? false,
  question.options.map(option => [option.value, option.label]),
]);
export const sameManagedQuestions = (before: EventQuestionInput[], after: EventQuestionInput[]) =>
  same(questionProjection(before), questionProjection(after));

const inputFields = {
  title: "title",
  duration: "durationMinutes",
  location: "locations",
  questions: "questions",
} as const;

export function changedManagedEventFields(current: EventTypeRecord, next: EventDetailsInput): Array<keyof typeof inputFields> {
  const changed: Array<keyof typeof inputFields> = [];
  if (next.title !== current.title) changed.push("title");
  if (next.durationMinutes !== current.durationMinutes || !same(eventDurationOptions(next), eventDurationOptions(current))) changed.push("duration");
  if (!same(offeredLocations(next), offeredLocations(current))) changed.push("location");
  if (!sameManagedQuestions(current.questions, next.questions)) changed.push("questions");
  return changed;
}

export function enforceManagedFields(changed: ReturnType<typeof changedManagedEventFields>, fields: ManagedTemplateField[]) {
  const locked = changed.find(field => fields.includes(field));
  if (locked) throw new ManagedTemplateError("managed_template_field_locked", inputFields[locked]);
}

export function managedTargetQuery(sourceId: string, fields: ManagedTemplateField[]) {
  return {
    sql: `SELECT c.id FROM managed_event_templates t JOIN managed_event_copies c ON c.template_id=t.id
      WHERE t.source_event_type_id=? AND EXISTS (
        SELECT 1 FROM json_each(t.locked_fields_json) WHERE value IN (SELECT value FROM json_each(?))
      )`,
    params: [sourceId, JSON.stringify(fields)],
  };
}

/** A scoped credential cannot indirectly change another host through a source event. */
export function scopedManagedWriteGuard(db: D1Database, sourceId: string, fields: ManagedTemplateField[]) {
  if (!fields.length) return [];
  const target = managedTargetQuery(sourceId, fields);
  return [db.prepare(`INSERT INTO managed_event_assertions(value) SELECT 0 WHERE EXISTS (${target.sql})`).bind(...target.params)];
}
