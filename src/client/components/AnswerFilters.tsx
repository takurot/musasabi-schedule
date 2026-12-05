import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/Layout';
import { attendanceLabels, carpoolLabels } from '../../shared/answer-options';
import type { LunchMenu } from '../../shared/lunch-menu';
import { initialFilters } from '../hooks/filters';
import type { Filters } from '../hooks/filters';
export const selectClass =
  'min-h-tap max-w-full rounded-lg border border-border bg-surface px-2 text-base text-primary focus-visible:outline-2 focus-visible:outline-accent';
const grades = Array.from(
  { length: 6 },
  (_, i) => [`${i + 1}`, `${i + 1}年`] as const,
);
const options: Record<keyof Filters, readonly (readonly [string, string])[]> = {
  attendance: [['all', 'すべて'], ...Object.entries(attendanceLabels)],
  carpool: [
    ['all', 'すべて'],
    ...Object.entries(carpoolLabels).filter(
      ([id]) => id !== 'unanswered' && id !== 'required',
    ),
    ['unanswered', '参加者の乗合未回答'],
  ],
  lunch: [
    ['all', 'すべて'],
    ['ordered', '注文あり'],
    ['0', '不要'],
  ],
  grade: [['all', 'すべて'], ...grades],
  sort: [
    ['displayOrder', 'メンバーの表示順'],
    ['grade', '学年順'],
    ['name', 'ふりがな順'],
    ['attendance', '出欠順'],
  ],
};
const labels = {
  attendance: '出欠で絞り込み',
  carpool: '乗合で絞り込み',
  lunch: '弁当で絞り込み',
  grade: '学年で絞り込み',
  sort: '並び順',
};
export function AnswerFilters({
  value,
  carpool,
  lunch,
  menus,
  onChange,
  onOpenAttendance,
}: {
  value: Filters;
  carpool: boolean;
  lunch: boolean;
  menus?: LunchMenu[];
  onChange: (filters: Filters) => void;
  onOpenAttendance: () => void;
}) {
  function field(key: keyof Filters) {
    const choices =
      key === 'lunch'
        ? [
            ...options.lunch,
            ...(menus ?? []).map(
              ({ menuNumber, name }) =>
                [
                  String(menuNumber),
                  name ? `${menuNumber}番 ${name}` : `種類 ${menuNumber}`,
                ] as const,
            ),
          ]
        : options[key];
    return (
      <label key={key} className="grid min-w-0 gap-1 text-secondary">
        {labels[key]}
        <select
          className={selectClass}
          value={value[key]}
          onChange={(event) =>
            onChange({ ...value, [key]: event.target.value })
          }
        >
          {choices.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
    );
  }

  return (
    <HStack gap={2} wrap="wrap" align="end">
      {field('attendance')}
      <details>
        <summary className="min-h-tap cursor-pointer content-center text-accent focus-visible:outline-2 focus-visible:outline-accent">
          絞り込み・並び替え
        </summary>
        <HStack gap={2} wrap="wrap">
          {carpool && field('carpool')}
          {lunch && field('lunch')}
          {field('grade')}
          {field('sort')}
        </HStack>
      </details>
      <Button
        label="絞り込みをリセット"
        onClick={() => onChange(initialFilters)}
      />
      <Button
        label="出欠リスト"
        variant="primary"
        aria-haspopup="dialog"
        className="min-h-tap bg-blue-700! text-white! hover:bg-blue-800! active:bg-blue-900!"
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          onOpenAttendance();
        }}
      />
    </HStack>
  );
}
