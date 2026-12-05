import { z } from 'zod';

const schema = z.object({
  operator: z
    .string()
    .refine(
      (value) => [...value].length <= 20 && !/[\p{Cc}\p{Cs}]/u.test(value),
    ),
});
export type DeviceSettings = z.infer<typeof schema>;
const empty: DeviceSettings = { operator: '' };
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
