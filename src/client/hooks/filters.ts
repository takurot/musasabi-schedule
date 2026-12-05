import { isAttending, rideWithDefault } from '../../shared/answer-options';
import { answerLunchOrders } from '../../shared/schemas';
import type { Participant } from '../../shared/schemas';
export const initialFilters = {
  attendance: 'all',
  carpool: 'all',
  lunch: 'all',
  grade: 'all',
  sort: 'displayOrder',
};
export type Filters = typeof initialFilters;
const order = { unanswered: 0, present: 1, late: 2, early: 3, absent: 4 };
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
function matchLunch(row: Participant, filter: string) {
  if (filter === 'all') return true;
  if (!isAttending(row.attendance)) return false;
  const orders = answerLunchOrders(row);
  if (filter === 'ordered') return orders.length > 0;
  if (filter === '0') return orders.length === 0;
  return orders.some(({ menuNumber }) => menuNumber === Number(filter));
}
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
            (isAttending(r.attendance) &&
              rideWithDefault(r.carpool) === f.carpool)) &&
          (!lunch || matchLunch(r, f.lunch)) &&
          (f.grade === 'all' || r.grade === Number(f.grade))),
    )
    .sort((a, b) =>
      f.sort === 'name'
        ? byName(a, b)
        : f.sort === 'attendance'
          ? order[a.attendance] - order[b.attendance] || byGrade(a, b)
          : f.sort === 'grade'
            ? byGrade(a, b)
            : 0,
    );
}
