import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/Layout';
import { initialFilters } from '../hooks/filters';
import type { Filters } from '../hooks/filters';
export const selectClass =
  'min-h-tap max-w-full rounded-lg border border-border bg-surface px-2 text-base text-primary focus-visible:outline-2 focus-visible:outline-accent';
const grades = Array.from(
  { length: 6 },
  (_, i) => [`${i + 1}`, `${i + 1}年`] as const,
);
const options: Record<keyof Filters, readonly (readonly [string, string])[]> = {
  attendance: [
    ['all', 'すべて'],
    ['unanswered', '未回答'],
    ['present', '出席'],
    ['absent', '欠席'],
  ],
  carpool: [
    ['all', 'すべて'],
    ['required', '必要'],
    ['not_required', '不要'],
    ['unanswered', '出席者の乗合未回答'],
  ],
  lunch: [
    ['all', 'すべて'],
    ['ordered', '注文あり'],
    ['0', '不要'],
    ...grades.slice(0, 5).map(([v]) => [v, `種類 ${v}`] as const),
  ],
  grade: [['all', 'すべて'], ...grades],
  sort: [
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
  onChange,
}: {
  value: Filters;
  carpool: boolean;
  lunch: boolean;
  onChange: (filters: Filters) => void;
}) {
  return (
    <HStack gap={2} wrap="wrap">
      {(Object.keys(labels) as (keyof Filters)[])
        .filter((k) => (k !== 'carpool' || carpool) && (k !== 'lunch' || lunch))
        .map((k) => (
          <label key={k} className="grid min-w-0 gap-1 text-secondary">
            {labels[k]}
            <select
              className={selectClass}
              value={value[k]}
              onChange={(e) => onChange({ ...value, [k]: e.target.value })}
            >
              {options[k].map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        ))}
      <Button
        label="絞り込みをリセット"
        onClick={() => onChange(initialFilters)}
      />
    </HStack>
  );
}
