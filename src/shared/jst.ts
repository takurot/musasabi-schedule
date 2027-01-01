const monthPattern = /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/;
const jst = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
export const currentDate = (now = new Date()) => jst.format(now);
export const currentMonth = (now = new Date()) => currentDate(now).slice(0, 7);
export const validMonth = (value: string) => monthPattern.test(value);
export function validScheduleDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !validMonth(value.slice(0, 7)))
    return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}
export function moveMonth(month: string, delta: number) {
  const [year, m] = month.split('-').map(Number);
  const absolute = year * 12 + m - 1 + delta;
  return `${String(Math.floor(absolute / 12)).padStart(4, '0')}-${String((absolute % 12) + 1).padStart(2, '0')}`;
}
export function eventStatus(
  state: 'scheduled' | 'cancelled',
  date: string,
  end: string | null,
  now: number,
) {
  if (state === 'cancelled') return 'cancelled';
  const endAt = Date.parse(`${date}T${end ? `${end}:00` : '23:59:59'}+09:00`);
  return now >= endAt ? 'finished' : 'scheduled';
}
