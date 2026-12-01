import type { ImportPlan } from '../../../../modules/import-kit/src/d1/index.ts';
import type { SourceData } from './source';

type BookingPayload = {
  raw: {
    event: SourceData['scheduled_events'][number];
    invitees: SourceData['invitees'];
  };
};

export function intakeReview(plan: ImportPlan) {
  return plan.entries.flatMap(entry => {
    if (entry.source.kind !== 'booking' || entry.erased || !entry.effects.length) return [];
    const { event, invitees } = (entry.source.payload as unknown as BookingPayload).raw;
    const invitee = invitees.find(item => item.status === 'active');
    if (!invitee?.questions_and_answers.length) return [];
    return [{
      sourceId: entry.source.sourceId,
      name: invitee.name,
      startAt: event.start_time,
      answers: invitee.questions_and_answers.map(({ question, answer }) => ({ question, answer })),
    }];
  });
}
