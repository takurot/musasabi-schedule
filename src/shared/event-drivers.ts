import { z } from 'zod';
import { version } from './schemas';

export const driverDraft = z.strictObject({
  displayName: z
    .string()
    .refine((value) => !/\p{Cc}/u.test(value))
    .pipe(z.string().trim().min(1).max(60)),
  seats: z.int().positive(),
});
export const driverPatch = z.union([
  driverDraft.extend({ version }),
  z.strictObject({ version, cancelled: z.literal(true) }),
]);
const driverRecord = driverDraft.extend({ id: z.string(), version });
export const driverList = z.object({
  editable: z.boolean(),
  drivers: z.array(driverRecord),
});
export type DriverRecord = z.infer<typeof driverRecord>;
export type DriverDraft = z.infer<typeof driverDraft>;
export type DriverPatch = z.infer<typeof driverPatch>;
