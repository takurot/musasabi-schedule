import { z } from 'zod';

export const defaultLunchMenuNumbers = [1, 2, 3, 4, 5] as const;
export const lunchMenuNumbers = [...defaultLunchMenuNumbers, 6, 7] as const;
export const maxLunchMenuNumber = lunchMenuNumbers.length;
export const lunchMenuNumber = z.int().min(1).max(maxLunchMenuNumber);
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
      /^\/api\/(?:events\/[^/?#]+\/lunch-menus\/[1-7]|lunch-menus\/[1-5])\/image\?v=[a-f0-9]{64}$/,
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
export const lunchMenuList = z.object({
  menus: z
    .array(
      lunchMenu.extend({
        menuNumber: z.int().min(1).max(defaultLunchMenuNumbers.length),
      }),
    )
    .length(defaultLunchMenuNumbers.length),
});

export const eventLunchMenuDrafts = z
  .array(lunchMenuUpdate.extend({ menuNumber: lunchMenuNumber }))
  .min(defaultLunchMenuNumbers.length)
  .max(maxLunchMenuNumber)
  .refine((menus) =>
    menus.every((menu, index) => menu.menuNumber === index + 1),
  );
export type EventLunchMenuDraft = z.infer<typeof eventLunchMenuDrafts>[number];

export const eventLunchMenuEdit = z.strictObject({
  editBaseline: z.string().regex(/^[a-f0-9]{64}$/),
  menus: eventLunchMenuDrafts,
  inlineProtection: z
    .strictObject({
      removed: z.array(lunchMenuNumber).max(maxLunchMenuNumber),
      priceConfirmations: z
        .array(
          z.strictObject({
            menuNumber: lunchMenuNumber,
            quantity: z.int().positive(),
          }),
        )
        .max(maxLunchMenuNumber),
    })
    .optional(),
});
export type EventLunchMenuEdit = z.infer<typeof eventLunchMenuEdit>;

export const eventLunchMenuList = z.object({
  editBaseline: eventLunchMenuEdit.shape.editBaseline.optional(),
  refreshAllowed: z.boolean(),
  editAllowed: z.boolean(),
  menus: z
    .array(
      lunchMenu.extend({
        orderedQuantity: z.int().nonnegative(),
        protectedOrderQuantity: z.int().nonnegative().optional(),
      }),
    )
    .min(defaultLunchMenuNumbers.length)
    .max(maxLunchMenuNumber),
});
