import { z } from 'zod';

const surname = z.string().min(1).max(60);
const photoRevision = z.string().regex(/^[a-f0-9]{64}$/);

export const eventPhotoSlot = z.union([z.literal(1), z.literal(2)]);
export type EventPhotoSlot = z.infer<typeof eventPhotoSlot>;

export const eventPhoto = z.object({
  slot: eventPhotoSlot,
  url: z
    .string()
    .regex(/^\/api\/events\/[^/?#]+\/display\/photos\/[12]\?v=[a-f0-9]{64}$/)
    .nullable(),
  revision: photoRevision.nullable(),
});

export const eventDuty = z.object({ dutySurname: surname.nullable() });
export const eventDutyChange = z.strictObject({
  surname: z.string().trim().min(1).max(60).nullable(),
  baseline: surname.nullable(),
});
export const eventDisplay = eventDuty.extend({
  dutyOptions: surname.array().optional(),
  editableDuty: z.boolean(),
  editablePhotos: z.boolean(),
  photos: z.tuple([eventPhoto, eventPhoto]),
});
