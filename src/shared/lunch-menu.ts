import { z } from 'zod';

export const lunchMenuNumber = z.int().min(1).max(5);
export const lunchMenuNumbers = [1, 2, 3, 4, 5] as const;
export const lunchMenuImageLimit = 1024 * 1024;
const price = z.int().nonnegative().max(999_999_999).nullable();

export const lunchMenu = z.object({
  menuNumber: lunchMenuNumber,
  name: z.string().nullable(),
  priceYen: price,
  description: z.string().nullable(),
  enabled: z.boolean(),
  imageUrl: z
    .string()
    .regex(
      /^\/api\/(?:events\/[^/?#]+\/)?lunch-menus\/[1-5]\/image\?v=[a-f0-9]{64}$/,
    )
    .nullable(),
});
export type LunchMenu = z.infer<typeof lunchMenu>;

export const lunchMenuUpdate = z.strictObject({
  name: z.string().trim().min(1).max(100).nullable(),
  priceYen: price,
  description: z.string().trim().min(1).max(500).nullable(),
  enabled: z.boolean(),
});
export const lunchMenuList = z.object({ menus: z.array(lunchMenu).length(5) });
export const eventLunchMenuList = lunchMenuList.extend({
  refreshAllowed: z.boolean(),
});
