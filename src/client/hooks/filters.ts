import type { Participant } from '../../shared/schemas';
export const initialFilters = {
  attendance: 'all',
  carpool: 'all',
  lunch: 'all',
  grade: 'all',
  sort: 'grade',
};
export type Filters = typeof initialFilters;
const order = { unanswered: 0, present: 1, absent: 2 };
const collator = new Intl.Collator('ja');
const byName = (a: Participant, b: Participant) => {
  if (a.furigana === null && b.furigana !== null) return 1;
  if (a.furigana !== null && b.furigana === null) return -1;
  return (
    collator.compare(a.furigana ?? '', b.furigana ?? '') ||
    a.memberId.localeCompare(b.memberId, 'en')
  );
};
const byGrade = (a: Participant, b: Participant) =>
  a.grade - b.grade || byName(a, b);
export function visibleRows(
  rows: Participant[],
  f: Filters,
  carpool: boolean,
  lunch: boolean,
  pinned: (id: string) => boolean,
) {
  return rows
    .filter(
      (r) =>
        pinned(r.memberId) ||
        ((f.attendance === 'all' || r.attendance === f.attendance) &&
          (!carpool ||
            f.carpool === 'all' ||
            (r.attendance === 'present' && r.carpool === f.carpool)) &&
          (!lunch ||
            f.lunch === 'all' ||
            (r.attendance === 'present' &&
              (f.lunch === 'ordered'
                ? r.lunchType > 0
                : r.lunchType === Number(f.lunch)))) &&
          (f.grade === 'all' || r.grade === Number(f.grade))),
    )
    .sort((a, b) =>
      f.sort === 'name'
        ? byName(a, b)
        : f.sort === 'attendance'
          ? order[a.attendance] - order[b.attendance] || byGrade(a, b)
          : byGrade(a, b),
    );
}
