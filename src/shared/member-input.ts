import { z } from 'zod';
import { validScheduleDate } from './jst';

export const memberInput = z.strictObject({
  lastName: z.string().trim().min(1).max(60),
  firstName: z.string().trim().min(1).max(60),
  grade: z.int().min(1).max(6),
  furigana: z.string().trim().max(120).nullish(),
  groupName: z.string().trim().max(60).nullish(),
  status: z
    .enum(['active', 'inactive', 'withdrawn', 'graduated'])
    .default('active'),
  jerseyNumber: z.int().min(0).max(999).nullish(),
  joinedAt: z.string().refine(validScheduleDate).nullish(),
  leftAt: z.string().refine(validScheduleDate).nullish(),
  displayOrder: z.int().min(0).max(9999).nullish(),
});
export type MemberInput = z.infer<typeof memberInput>;
export const memberRecord = memberInput.extend({ id: z.string() });
