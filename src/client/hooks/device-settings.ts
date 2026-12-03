import { z } from 'zod';

const schema = z.object({
  childIds: z.array(z.string()).max(50),
  pin: z.boolean(),
  only: z.boolean(),
  operator: z
    .string()
    .refine(
      (value) => [...value].length <= 20 && !/[\p{Cc}\p{Cs}]/u.test(value),
    ),
});
export type DeviceSettings = z.infer<typeof schema>;
const empty: DeviceSettings = {
  childIds: [],
  pin: false,
  only: false,
  operator: '',
};
const cache = new Map<string, DeviceSettings>();
let activeTeam: string | undefined;
export function setActiveTeam(team?: string) {
  activeTeam = team;
}
export function readDevice(team?: string): DeviceSettings {
  if (!team) return empty;
  const existing = cache.get(team);
  if (existing) return existing;
  try {
    const parsed = schema.safeParse(
      JSON.parse(localStorage.getItem(`musasabi-device:${team}`) ?? 'null'),
    );
    return parsed.success ? parsed.data : empty;
  } catch {
    return empty;
  }
}
export function writeDevice(team: string, settings: DeviceSettings) {
  const parsed = schema.safeParse(settings);
  if (!parsed.success) return false;
  cache.set(team, parsed.data);
  try {
    localStorage.setItem(
      `musasabi-device:${team}`,
      JSON.stringify(parsed.data),
    );
  } catch {
    /* retain the current page preference */
  }
  return true;
}
export const activeTeamId = () => activeTeam;
export const activeOperator = () => readDevice(activeTeam).operator.trim();
export function preferredRows<T extends { memberId: string }>(
  rows: T[],
  settings: DeviceSettings,
) {
  const keys = new Set(settings.childIds);
  if (settings.only) return rows.filter((row) => keys.has(row.memberId));
  return settings.pin
    ? [...rows].sort(
        (a, b) => Number(keys.has(b.memberId)) - Number(keys.has(a.memberId)),
      )
    : rows;
}
