import { z } from 'zod';
import {
  attendanceDetails,
  attendanceOptions,
  carpoolDetails,
  carpoolOptions,
} from './answer-options';
import {
  defaultLunchMenuNumbers,
  lunchMenuNumber,
  maxLunchMenuNumber,
} from './lunch-menu';

export const attendance = z.enum(attendanceOptions);
export const carpool = z.enum(carpoolOptions);
const answerDetails = {
  attendanceDetail: z.enum(attendanceDetails).nullish(),
  carpoolDetail: z.enum(carpoolDetails).nullish(),
};
export const lunchType = z.int().min(0).max(maxLunchMenuNumber);
export const maxLunchQuantity = 10;
export const lunchQuantity = z.int().min(0).max(maxLunchQuantity);
const lunchOrder = z.strictObject({
  menuNumber: lunchMenuNumber,
  quantity: z.int().min(1).max(maxLunchQuantity),
});
export type LunchOrder = z.infer<typeof lunchOrder>;
export const lunchOrders = z
  .array(lunchOrder)
  .max(maxLunchMenuNumber)
  .refine(
    (orders) =>
      new Set(orders.map(({ menuNumber }) => menuNumber)).size ===
        orders.length &&
      orders.reduce((total, { quantity }) => total + quantity, 0) <=
        maxLunchQuantity,
  );
export const maxAnswerRemarksLength = 500;
const remarks = z.string().max(maxAnswerRemarksLength).nullable();

export const version = z.int().positive();
export const errorCode = z.enum([
  'INVALID_REQUEST',
  'UNAUTHORIZED',
  'INVALID_CREDENTIALS',
  'RATE_LIMITED',
  'FORBIDDEN',
  'DEADLINE_EXCEEDED',
  'EVENT_CLOSED',
  'NOT_FOUND',
  'VERSION_CONFLICT',
  'VALIDATION_ERROR',
  'INTERNAL_ERROR',
]);
export type ErrorCode = z.infer<typeof errorCode>;
const fields = {
  attendance,
  carpool,
  lunchType,
  lunchQuantity,
  lunchOrders: lunchOrders.optional(),
  remarks: remarks.optional(),
};
export const answerValues = z.object(fields);
export type AnswerValues = z.infer<typeof answerValues>;
export function answerLunchOrders(
  answer: Pick<AnswerValues, 'lunchType' | 'lunchQuantity' | 'lunchOrders'>,
): LunchOrder[] {
  return (
    answer.lunchOrders ??
    (answer.lunchType > 0
      ? [{ menuNumber: answer.lunchType, quantity: answer.lunchQuantity }]
      : [])
  );
}
export const answerPatch = answerValues
  .partial()
  .extend({ version, ...answerDetails })
  .refine(
    (patch) =>
      patch.lunchOrders === undefined ||
      (patch.lunchType === undefined && patch.lunchQuantity === undefined),
  )
  .refine(
    (patch) =>
      (patch.attendanceDetail === undefined ||
        patch.attendance === 'present') &&
      (patch.carpoolDetail === undefined || patch.carpool === 'required'),
  );
export type AnswerPatch = z.infer<typeof answerPatch>;
export const patchStructure = z
  .strictObject({
    attendance: z.unknown().optional(),
    attendanceDetail: z.unknown().optional(),
    carpool: z.unknown().optional(),
    carpoolDetail: z.unknown().optional(),
    lunchType: z.unknown().optional(),
    lunchQuantity: z.unknown().optional(),
    lunchOrders: z.unknown().optional(),
    remarks: z.unknown().optional(),
    version: z.unknown(),
  })
  .refine(
    (data) => Object.hasOwn(data, 'version') && Object.keys(data).length > 1,
  );
export const confirmedAnswer = answerValues.extend({
  eventId: z.string(),
  memberId: z.string(),
  version,
  updatedAt: z.string().nullable(),
});
export type ConfirmedAnswer = z.infer<typeof confirmedAnswer>;
export const participant = confirmedAnswer.omit({ eventId: true }).extend({
  name: z.string(),
  furigana: z.string().nullable(),
  grade: z.int().min(1).max(6),
  displayOrder: z.int().min(0).max(9999).nullable().optional(),
  editable: z.boolean(),
});
export type Participant = z.infer<typeof participant>;
export const participantList = z.object({
  eventId: z.string(),
  eventDate: z.iso.date(),
  title: z.string(),
  participants: z.array(participant),
});

// Cached clients can still parse the original status fields while newer clients read the details.
export function answerForWire<
  T extends Pick<AnswerValues, 'attendance' | 'carpool'>,
>(answer: T) {
  const { attendance, carpool } = answer;
  const attendanceDetail =
    attendance === 'late' || attendance === 'early' ? attendance : undefined;
  const carpoolDetail =
    carpool === 'outbound' || carpool === 'return' || carpool === 'round_trip'
      ? carpool
      : undefined;
  return {
    ...answer,
    attendance: attendanceDetail ? 'present' : attendance,
    carpool: carpoolDetail ? 'required' : carpool,
    ...(attendanceDetail && { attendanceDetail }),
    ...(carpoolDetail && { carpoolDetail }),
  };
}

function decodeAnswer<T extends Pick<AnswerValues, 'attendance' | 'carpool'>>({
  attendanceDetail,
  carpoolDetail,
  ...row
}: T & {
  attendanceDetail?: (typeof attendanceDetails)[number] | null;
  carpoolDetail?: (typeof carpoolDetails)[number] | null;
}) {
  return {
    ...row,
    attendance:
      row.attendance === 'present'
        ? (attendanceDetail ?? row.attendance)
        : row.attendance,
    carpool:
      row.carpool === 'required' ? (carpoolDetail ?? row.carpool) : row.carpool,
  };
}

export const confirmedAnswerFromWire = confirmedAnswer
  .extend(answerDetails)
  .transform(decodeAnswer<ConfirmedAnswer>);
export const participantListFromWire = participantList.extend({
  participants: z.array(
    participant.extend(answerDetails).transform(decodeAnswer<Participant>),
  ),
});
export const eventDetail = z.object({
  id: z.string(),
  title: z.string(),
  eventType: z.string(),
  eventDate: z.iso.date(),
  meetingTime: z.string().nullable(),
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  location: z.string().nullable(),
  mapUrl: z.string().nullable(),
  opponent: z.string().nullable(),
  description: z.string().nullable(),
  responseDeadline: z.string().nullable(),
  carpoolEnabled: z.boolean(),
  lunchEnabled: z.boolean(),
  status: z.enum(['scheduled', 'finished', 'cancelled']),
});
export type EventDetail = z.infer<typeof eventDetail>;
const counts = {
  present: z.int().nonnegative(),
  late: z.int().nonnegative().optional(),
  early: z.int().nonnegative().optional(),
  absent: z.int().nonnegative(),
  unanswered: z.int().nonnegative(),
};
export const monthlyEvent = eventDetail.extend({
  ...counts,
  dutySurname: z.string().nullable().optional(),
  responseOpen: z.boolean().optional(),
});
export type MonthlyEvent = z.infer<typeof monthlyEvent>;
export const monthlyEvents = z.object({
  month: z.string(),
  events: z.array(monthlyEvent),
});
export const monthlyReport = z.object({
  month: z.string(),
  members: z.array(
    z.object({
      memberId: z.string(),
      name: z.string(),
      grade: z.int().min(1).max(6),
      total: z.int().nonnegative(),
      ...counts,
      attendanceRate: z.number().min(0).max(1).nullable(),
    }),
  ),
});
export type MonthlyReport = z.infer<typeof monthlyReport>;
export const summary = z.object({
  eventId: z.string(),
  eventDate: z.iso.date(),
  ...counts,
  total: z.int().nonnegative(),
  responseRate: z.number().nullable(),
  attendanceRate: z.number().nullable(),
  carpool: z
    .object({
      required: z.int(),
      notRequired: z.int(),
      unanswered: z.int(),
      outbound: z.int().nonnegative().optional(),
      returnOnly: z.int().nonnegative().optional(),
      roundTrip: z.int().nonnegative().optional(),
    })
    .nullable(),
  lunch: z
    .object({
      total: z.int(),
      byType: z
        .array(z.int())
        .min(defaultLunchMenuNumbers.length)
        .max(maxLunchMenuNumber),
      pricing: z
        .object({
          menus: z
            .array(
              z.object({
                menuNumber: lunchMenuNumber,
                name: z.string().nullable(),
                priceYen: z.int().nonnegative().nullable(),
                subtotalYen: z.int().nonnegative().nullable(),
              }),
            )
            .min(defaultLunchMenuNumbers.length)
            .max(maxLunchMenuNumber),
          totalYen: z.int().nonnegative().nullable(),
        })
        .optional(),
    })
    .nullable(),
});
export type Summary = z.infer<typeof summary>;
export const failedEnvelope = z.object({
  success: z.literal(false),
  data: z.null(),
  error: z.object({
    code: errorCode,
    message: z.string(),
    details: z.unknown(),
  }),
});
export const successEnvelope = <T extends z.ZodType>(data: T) =>
  z.object({ success: z.literal(true), data, error: z.null() });
