import { z } from 'zod';
import { validScheduleDate } from './jst';

export const activeMemberLimit = 500;
export const memberStatus = z.enum([
  'active',
  'inactive',
  'withdrawn',
  'graduated',
]);

const memberFields = z.strictObject({
  lastName: z.string().trim().min(1).max(60),
  firstName: z.string().trim().min(1).max(60),
  grade: z.int().min(1).max(6),
  furigana: z.string().trim().max(120).nullish(),
  groupName: z.string().trim().max(60).nullish(),
  status: memberStatus,
  jerseyNumber: z.int().min(0).max(999).nullish(),
  joinedAt: z.string().refine(validScheduleDate).nullish(),
  leftAt: z.string().refine(validScheduleDate).nullish(),
  displayOrder: z.int().min(0).max(9999).nullish(),
});
export const memberInput = memberFields.extend({
  status: memberFields.shape.status.default('active'),
});
export const memberPatch = memberFields.partial();
export type MemberInput = z.infer<typeof memberInput>;
export const memberRecord = memberFields.extend({ id: z.string() });
