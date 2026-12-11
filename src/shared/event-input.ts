import { z } from 'zod';
import { validScheduleDate } from './jst';
import { eventLunchMenuDrafts } from './lunch-menu';

const clockTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .nullish();
const optional = z.string().trim().max(300).nullish();
const ids = z
  .array(z.string().regex(/^[A-Za-z0-9_-]{1,80}$/))
  .min(1)
  .max(80);
export const targets = z
  .discriminatedUnion('targetType', [
    z.object({
      targetType: z.literal('all'),
      targetFilter: z.null().optional(),
    }),
    z.object({
      targetType: z.literal('grades'),
      targetFilter: z.array(z.int().min(1).max(6)).min(1).max(6),
    }),
    z.object({
      targetType: z.literal('groups'),
      targetFilter: z.array(z.string().trim().min(1).max(60)).min(1).max(40),
    }),
    z.object({ targetType: z.literal('members'), targetFilter: ids }),
  ])
  .refine(
    ({ targetFilter }) =>
      !targetFilter ||
      new Set<string | number>(targetFilter).size === targetFilter.length,
    { path: ['targetFilter'] },
  );
const eventType = z.enum([
  'practice',
  'practice_game',
  'official_game',
  'tournament',
  'event',
  'meeting',
  'other',
]);
type EventType = z.infer<typeof eventType>;
export const eventTypeLabels = {
  practice: '通常練習',
  practice_game: '練習試合',
  official_game: '公式試合',
  tournament: '大会',
  event: 'イベント',
  meeting: '保護者会',
  other: 'その他',
} satisfies Record<EventType, string>;

export function isEventType(value: string): value is EventType {
  return Object.hasOwn(eventTypeLabels, value);
}

export const eventMapUrl = z.url({ protocol: /^https?$/ }).max(400);

export const eventInput = z
  .strictObject({
    title: z.string().trim().min(1).max(100),
    eventType,
    eventDate: z.string().refine(validScheduleDate),
    meetingTime: clockTime,
    startTime: clockTime,
    endTime: clockTime,
    location: optional,
    mapUrl: eventMapUrl.nullish(),
    opponent: optional,
    description: z.string().trim().max(2000).nullish(),
    responseDeadline: z.iso.datetime().nullish(),
    carpoolEnabled: z.boolean().default(true),
    lunchEnabled: z.boolean().default(true),
    eventLunchMenus: eventLunchMenuDrafts.optional(),
    status: z.enum(['scheduled', 'cancelled']).default('scheduled'),
    targetType: z.unknown().default('all'),
    targetFilter: z.unknown().optional(),
  })
  .refine(
    ({ startTime, endTime }) => !startTime || !endTime || startTime < endTime,
    { path: ['endTime'] },
  );

export const eventRecurrenceInput = z.strictObject({
  frequency: z.enum(['weekly', 'biweekly', 'monthly']),
  weekdays: z
    .array(z.int().min(0).max(6))
    .min(1)
    .max(7)
    .refine((values) => new Set(values).size === values.length),
  endDate: z.string().refine(validScheduleDate),
});

export const createEventInput = eventInput.safeExtend({
  recurrence: eventRecurrenceInput.optional(),
});

export const eventEditBaseline = z.string().regex(/^[a-f0-9]{64}$/);

export const eventDeadlineList = z
  .array(z.tuple([z.string().refine(validScheduleDate), z.iso.datetime()]))
  .max(100);

export const managedEventInput = eventInput.safeExtend({
  recurrenceId: z.string().nullable().optional(),
  editBaseline: eventEditBaseline.optional(),
  recurrenceDeadlines: eventDeadlineList.optional(),
});

export const recurrenceScope = z.enum(['single', 'following', 'all']);
