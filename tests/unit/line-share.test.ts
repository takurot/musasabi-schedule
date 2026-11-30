import { describe, expect, it } from 'vitest';
import { formatLineShare } from '../../src/client/lib/line-share';

const event = {
  eventDate: '2026-12-06',
  title: '練習試合',
  meetingTime: '08:00',
  location: 'チームグラウンド',
  responseDeadline: '2026-12-04T12:00:00.000Z',
  carpoolEnabled: true,
  lunchEnabled: true,
};
const totals = {
  present: 24,
  absent: 3,
  unanswered: 2,
  carpool: { required: 10, notRequired: 8, unanswered: 6 },
  lunch: { byType: [8, 5, 0, 0, 0], total: 13 },
};

describe('REP-006 LINE daily summary', () => {
  it('matches the specification example and never includes row identities', () => {
    const payload = { ...totals, rows: [{ name: '共有に含めない架空選手' }] };
    expect(formatLineShare(event, payload)).toBe(`【12月6日（日）練習試合】
集合時間：8:00
集合場所：チームグラウンド

■ 出欠状況
出席：24名
欠席：3名
未回答：2名

■ 車の乗合
必要：10名
不要：8名
未回答：6名

■ 弁当注文
1番：8個
2番：5個
合計：13個

回答期限：12月4日（金）21:00`);
  });

  it.each([
    [true, true],
    [true, false],
    [false, true],
    [false, false],
  ])(
    'follows enabled sections %s / %s even with zero counts',
    (carpoolEnabled, lunchEnabled) => {
      const text = formatLineShare(
        { ...event, carpoolEnabled, lunchEnabled },
        {
          present: 0,
          absent: 0,
          unanswered: 0,
          carpool: { required: 0, notRequired: 0, unanswered: 0 },
          lunch: { total: 0, byType: [0, 0, 0, 0, 0] },
        },
      );
      expect(text).toContain('出席：0名');
      expect(text.includes('■ 車の乗合')).toBe(carpoolEnabled);
      expect(text.includes('■ 弁当注文')).toBe(lunchEnabled);
      expect(text.includes('合計：0個')).toBe(lunchEnabled);
      expect(text).not.toContain('1番：0個');
    },
  );

  it('keeps provided totals instead of summing entries and preserves menu positions', () => {
    const data = { ...totals, lunch: { byType: [0, 2, 0, 0, 1], total: 12 } };
    const text = formatLineShare(event, data);
    expect(text).toContain('2番：2個\n5番：1個\n合計：12個');
  });

  it('handles the JST date rollover and omits unset metadata or unavailable sections', () => {
    const input = {
      ...event,
      meetingTime: null,
      location: null,
      responseDeadline: '2026-12-31T15:03:00.000Z',
    };
    const data = { ...totals, carpool: null, lunch: null };
    const text = formatLineShare(input, data);
    expect(text).toContain('回答期限：1月1日（金）0:03');
    expect(text).not.toMatch(/集合時間|集合場所|■ 車の乗合|■ 弁当注文/);
    expect(
      formatLineShare({ ...input, responseDeadline: null }, data),
    ).not.toContain('回答期限');
  });
});
