import { expect, it } from 'vitest';
import { SaveQueue } from '../../src/client/hooks/saveQueue';
import { visibleRows, initialFilters } from '../../src/client/hooks/filters';
import type {
  AnswerPatch,
  Participant,
  ConfirmedAnswer,
} from '../../src/shared/schemas';

const initial: Participant = {
  memberId: 'm1',
  name: '架空',
  furigana: 'がっこう',
  grade: 2,
  attendance: 'present',
  carpool: 'unanswered',
  lunchType: 0,
  lunchQuantity: 0,
  version: 1,
  updatedAt: null,
  editable: true,
};
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
it('MVP-SAVE processes same-row work with latest version and stops after uncertainty', async () => {
  const calls: AnswerPatch[] = [];
  let finish!: (value: ConfirmedAnswer) => void;
  const pending = new Promise<ConfirmedAnswer>((resolve) => {
    finish = resolve;
  });
  const queue = new SaveQueue(
    initial,
    async (p) => {
      calls.push(p);
      if (calls.length === 1) return pending;
      throw new Error('lost');
    },
    () => {},
    () => {},
  );
  queue.enqueue({ carpool: 'required' });
  queue.enqueue({ lunchType: 3 });
  queue.enqueue({ lunchType: 4 });
  expect(calls).toEqual([{ version: 1, carpool: 'required' }]);
  finish({ ...initial, eventId: 'e', version: 2, carpool: 'required' });
  await tick();
  expect(calls).toEqual([
    { version: 1, carpool: 'required' },
    { version: 2, lunchType: 3 },
  ]);
  expect(queue.state).toBe('uncertain');
  expect(queue.row.carpool).toBe('required');
  expect(queue.row.lunchType).toBe(0);
  queue.enqueue({ lunchType: 4 });
  expect(calls).toHaveLength(2);
  queue.reconcile({ ...initial, version: 3, lunchType: 3 });
  expect(queue.state).toBe('reconciled');
  queue.dismiss();
  expect(queue.state).toBe('idle');
});
it('MVP-FILTER combines filters and pins only recovery rows without changing data', () => {
  const second = {
    ...initial,
    memberId: 'm2',
    grade: 1,
    furigana: null,
    attendance: 'unanswered',
  } as const;
  const rows = [initial, second];
  const filters = {
    ...initialFilters,
    attendance: 'present',
    carpool: 'not_required',
    grade: '2',
  };
  expect(visibleRows(rows, filters, true, true, () => false)).toEqual([
    initial,
  ]);
  expect(
    visibleRows(
      rows,
      { ...filters, sort: 'grade' },
      false,
      false,
      (id) => id === 'm2',
    ),
  ).toEqual([second, initial]);
  expect(rows).toEqual([initial, second]);
});

it('MVP-FILTER sorts Japanese readings and treats unset labels in a stable order', () => {
  const n = (
    memberId: string,
    furigana: string | null,
    grade: number,
    attendance: Participant['attendance'],
    lunchType: number,
  ) => ({ ...initial, memberId, furigana, grade, attendance, lunchType });
  const rows = [
    n('b', null, 1, 'unanswered', 0),
    n('d', 'ボール', 2, 'present', 1),
    n('a', 'ボール', 2, 'present', 0),
    n('c', null, 2, 'absent', 0),
    n('e', 'がっこう', 3, 'present', 5),
  ];
  const ids = (p: Partial<typeof initialFilters>) =>
    visibleRows(rows, { ...initialFilters, ...p }, true, true, () => false).map(
      (r) => r.memberId,
    );
  expect(ids({ sort: 'name' })).toEqual(['e', 'a', 'd', 'b', 'c']);
  expect(ids({ sort: 'attendance' })).toEqual(['b', 'a', 'd', 'e', 'c']);
  expect(ids({ lunch: 'ordered' })).toEqual(['d', 'e']);
  expect(ids({ lunch: '0' })).toEqual(['a']);
  expect(ids({ lunch: '5' })).toEqual(['e']);
  expect(ids({ carpool: 'required' })).toEqual([]);
  expect(ids({ carpool: 'not_required' })).toEqual(['d', 'a', 'e']);
});

it('filters all positive lunch numbers and preserves the default server order', () => {
  const mixed = {
    ...initial,
    memberId: 'm2',
    displayOrder: 2,
    lunchType: 1,
    lunchQuantity: 1,
    lunchOrders: [
      { menuNumber: 1, quantity: 1 },
      { menuNumber: 3, quantity: 1 },
    ],
  };
  const rows = [{ ...initial, displayOrder: 1 }, mixed];
  expect(visibleRows(rows, initialFilters, true, true, () => false)).toEqual(
    rows,
  );
  expect(
    visibleRows(
      rows,
      { ...initialFilters, lunch: '3' },
      true,
      true,
      () => false,
    ),
  ).toEqual([mixed]);
  expect(
    visibleRows(
      rows,
      { ...initialFilters, lunch: '0' },
      true,
      true,
      () => false,
    ),
  ).toEqual([rows[0]]);
});
