import { expect, it } from 'vitest';
import {
  currentMonth,
  eventStatus,
  moveMonth,
  validMonth,
} from '../../src/shared/jst';
import { palette } from '../../src/client/styles/theme';
// @ts-expect-error The policy script runs natively as JavaScript.
import { tsxViolations } from '../../scripts/ui-policy.mjs';
function luminance(hex: string) {
  const values = hex
    .slice(1)
    .match(/../g)!
    .map((bytes) => Number.parseInt(bytes, 16) / 255)
    .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
}
const ratio = (a: string, b: string) => {
  const colors = [luminance(a), luminance(b)].sort((n, m) => m - n);
  return (colors[0] + 0.05) / (colors[1] + 0.05);
};
it('MVP-THEME validates WCAG without rounding and avoids failing state/hover combinations', () => {
  const pairs = [
    ['text', 'background'],
    ['text', 'surface'],
    ['text', 'hover'],
    ['secondary', 'surface'],
    ['secondary', 'background'],
    ['secondary', 'hover'],
    ['secondary', 'scheduleSaturday'],
    ['secondary', 'scheduleHoliday'],
    ['secondary', 'successSurface'],
    ['accent', 'surface'],
    ['onAccent', 'accent'],
    ['success', 'surface'],
    ['danger', 'surface'],
    ['danger', 'dangerSurface'],
    ['warning', 'surface'],
  ] as const;
  for (const mode of [0, 1])
    for (const [fg, bg] of pairs)
      expect(
        ratio(palette[fg][mode], palette[bg][mode]),
        `${fg}/${bg} ${mode}`,
      ).toBeGreaterThanOrEqual(4.5);
  expect(ratio(palette.danger[1], palette.hover[1])).toBeLessThan(4.5);
  expect(ratio(palette.success[0], palette.hover[0])).toBeLessThan(4.5);
});
it('MVP-JST uses JST months and inclusive end instants', () => {
  expect(currentMonth(new Date('2026-11-30T14:59:59Z'))).toBe('2026-11');
  expect(currentMonth(new Date('2026-11-30T15:00:00Z'))).toBe('2026-12');
  expect(moveMonth('2026-12', 1)).toBe('2027-01');
  expect(moveMonth('2027-01', -1)).toBe('2026-12');
  expect(validMonth('2026-12')).toBe(true);
  expect(validMonth('2026-13')).toBe(false);
  const before = Date.parse('2026-12-01T00:59:59Z'),
    end = before + 1000;
  expect(eventStatus('scheduled', '2026-12-01', '10:00', before)).toBe(
    'scheduled',
  );
  expect(eventStatus('scheduled', '2026-12-01', '10:00', end)).toBe('finished');
  expect(eventStatus('scheduled', '2026-12-01', '10:00', end + 1)).toBe(
    'finished',
  );
  expect(
    eventStatus(
      'scheduled',
      '2026-12-01',
      null,
      Date.parse('2026-12-01T14:59:59Z'),
    ),
  ).toBe('finished');
  expect(eventStatus('cancelled', '2026-12-01', null, end)).toBe('cancelled');
});
it('MVP-THEME rejects prohibited markup, color and style fixtures', () => {
  expect(
    tsxViolations(
      '<div style={{color:"#123456"}}><span className="p-[13px]"/></div>',
      true,
    ),
  ).toHaveLength(3);
  expect(tsxViolations("import './other.css';", true)).toHaveLength(1);
  expect(tsxViolations('<Card className="bg-surface p-4" />', true)).toEqual(
    [],
  );
});
