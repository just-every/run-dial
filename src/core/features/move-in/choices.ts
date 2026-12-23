import { z } from 'zod';
export const moveInLocation=z.object({type:z.enum(['google_meet','fixed_link','phone','in_person']),value:z.string().max(2000),label:z.string().max(120)});
/** The owner's choices for one review, the same from the page and from an agent. */
export const moveInChoices=z.object({skipEvents:z.array(z.string()).max(100).optional(),zone:z.string().max(100).optional(),skipAvailability:z.array(z.string()).max(100).optional(),locations:z.record(z.string(),moveInLocation).optional(),person:z.string().min(1).max(80).optional(),people:z.record(z.string(),z.string().min(1).max(80)).optional()}).strict();
