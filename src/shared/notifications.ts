import { z } from 'zod';

export const notificationCron = '*/15 * * * *';
export const notificationFeedCutoff = (now: number) => now - 7 * 86_400_000;
export const notificationKinds = [
  'event_created',
  'event_changed',
  'event_cancelled',
  'attendance_due',
  'deadline_reached',
  'carpool_due',
  'lunch_confirmed',
] as const;

export const notificationFeed = z.object({
  entries: z
    .array(
      z.object({
        kind: z.enum(notificationKinds),
        eventId: z.string(),
        title: z.string(),
        createdAt: z.iso.datetime(),
        count: z.int().nonnegative().nullable(),
      }),
    )
    .max(30),
});
