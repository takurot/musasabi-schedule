import { z } from 'zod';
import { validScheduleDate } from './jst';

export const auditTargetTypes = [
  'answer',
  'event',
  'event_driver',
  'event_carpool_plan',
  'member',
  'report',
  'team_settings',
  'team_login',
  'personal_account',
  'team_membership',
  'lunch_menu',
] as const;
const safeText = (max: number) =>
  z
    .string()
    .min(1)
    .refine((s) => [...s].length <= max && !/[\p{Cc}\p{Cs}]/u.test(s));
const date = z.string().refine(validScheduleDate);
const targetId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const answerId = z.tuple([targetId, targetId]);

function validEntityId(kind: string, id: string) {
  if (kind !== 'answer') return targetId.safeParse(id).success;
  try {
    return answerId.safeParse(JSON.parse(id)).success;
  } catch {
    return false;
  }
}

export const auditFilters = z
  .strictObject({
    operator: safeText(80).optional(),
    entityType: z.enum(auditTargetTypes).optional(),
    entityId: safeText(300).optional(),
    from: date.optional(),
    to: date.optional(),
  })
  .refine(
    ({ entityType, entityId, from, to }) =>
      (!entityId ||
        (entityType !== undefined && validEntityId(entityType, entityId))) &&
      (!from || !to || from <= to),
  );

export const auditEntry = z.object({
  id: z.string(),
  loginId: z.string().nullable(),
  operatorName: z.string().nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  createdAt: z.string(),
});
export type AuditEntry = z.infer<typeof auditEntry>;
export const auditPage = z.object({
  entries: z.array(auditEntry),
  nextCursor: z.string().nullable(),
});
