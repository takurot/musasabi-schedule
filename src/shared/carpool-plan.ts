import { z } from 'zod';

const passenger = z.object({ id: z.string(), name: z.string() });
export const carpoolPlan = z.object({
  editable: z.boolean(),
  status: z.enum(['empty', 'current', 'stale']),
  drivers: z.array(
    z.object({
      id: z.string(),
      displayName: z.string(),
      seats: z.int().positive(),
      passengers: z.array(passenger),
    }),
  ),
  unassigned: z.array(passenger),
});
export type CarpoolPlan = z.infer<typeof carpoolPlan>;
