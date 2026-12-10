// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { Summary } from '../../src/client/components/Summary';
import type {
  Participant,
  Summary as SummaryData,
} from '../../src/shared/schemas';

it('reports exceptions and payment details without the no-ride count', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement('main');
  const root = createRoot(host);
  const participant = (
    memberId: string,
    name: string,
    attendance: Participant['attendance'],
    carpool: Participant['carpool'],
    lunchType: number,
    remarks?: string,
  ): Participant => ({
    memberId,
    name,
    grade: 1,
    furigana: null,
    attendance,
    carpool,
    lunchType,
    lunchQuantity: lunchType ? 1 : 0,
    version: 0,
    updatedAt: null,
    editable: true,
    remarks,
  });
  const pricing = [
    { menuNumber: 1, name: 'からあげ', priceYen: 500, subtotalYen: 500 },
    { menuNumber: 2, name: null, priceYen: null, subtotalYen: null },
    { menuNumber: 3, name: null, priceYen: 0, subtotalYen: 0 },
  ];
  const data: SummaryData = {
    eventId: 'event',
    eventDate: '2026-12-05',
    present: 3,
    late: 1,
    early: 1,
    absent: 1,
    unanswered: 1,
    total: 5,
    responseRate: 0.8,
    attendanceRate: 0.6,
    carpool: { required: 2, outbound: 1, notRequired: 2, unanswered: 1 },
    lunch: {
      total: 3,
      byType: [1, 1, 1, 0, 0],
      pricing: { menus: pricing, totalYen: null },
    },
  };
  try {
    await act(async () => {
      root.render(
        <Summary
          data={data}
          visibleLunchNumbers={new Set([1, 2, 3])}
          stale={false}
          rows={[
            participant('a', '遅刻の選手', 'late', 'outbound', 1, '10時到着'),
            participant('b', '早退の選手', 'early', 'not_required', 2),
            participant('c', '出席の選手', 'present', 'required', 3),
            participant('d', '欠席の選手', 'absent', 'unanswered', 0, '都合'),
          ]}
        />,
      );
    });
    const text = host.textContent ?? '';
    expect(text).toContain('遅刻・早退・欠席');
    expect(text).toContain('10時到着');
    expect(text).toContain('都合');
    expect(text).toContain('未回答 1人');
    expect(text).toContain('行き 1');
    expect(text).toContain('区分未指定');
    expect(text).not.toContain('不要');
    expect(text).toContain('合計 3個');
    expect(text).toContain('未確定（確定分 500 円）');
    const detail = host.querySelector('details')?.textContent ?? '';
    expect(detail).toContain('早退の選手');
    expect(detail).toContain('未確定');
    expect(detail).toContain('出席の選手');
    expect(detail).toContain('0 円');
  } finally {
    await act(async () => root.unmount());
  }
});
