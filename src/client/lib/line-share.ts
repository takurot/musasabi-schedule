import type { EventDetail, Summary } from '../../shared/schemas';

type ShareEvent = Pick<
  EventDetail,
  | 'eventDate'
  | 'title'
  | 'meetingTime'
  | 'location'
  | 'responseDeadline'
  | 'carpoolEnabled'
  | 'lunchEnabled'
>;
type ShareTotals = Pick<
  Summary,
  'present' | 'absent' | 'unanswered' | 'carpool' | 'lunch'
>;

const jst = 'Asia/Tokyo';
const dateFormat = new Intl.DateTimeFormat('ja-JP', {
  timeZone: jst,
  month: 'numeric',
  day: 'numeric',
  weekday: 'short',
});
const timeFormat = new Intl.DateTimeFormat('ja-JP', {
  timeZone: jst,
  hourCycle: 'h23',
  hour: 'numeric',
  minute: '2-digit',
});

function jstDate(date: Date) {
  const parts = dateFormat.formatToParts(date);
  const value = (key: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === key)?.value;
  return `${value('month')}月${value('day')}日（${value('weekday')}）`;
}

export function formatLineShare(
  event: ShareEvent,
  totals: ShareTotals,
): string {
  const date = jstDate(new Date(`${event.eventDate}T00:00:00+09:00`));
  const header = [`【${date}${event.title}】`];
  if (event.meetingTime)
    header.push(`集合時間：${event.meetingTime.replace(/^0(?=\d:)/, '')}`);
  if (event.location) header.push(`集合場所：${event.location}`);
  const sections = [
    header,
    [
      '■ 出欠状況',
      `出席：${totals.present}名`,
      `欠席：${totals.absent}名`,
      `未回答：${totals.unanswered}名`,
    ],
  ];
  const { carpool, lunch } = totals;
  if (event.carpoolEnabled && carpool) {
    sections.push([
      '■ 車の乗合',
      `必要：${carpool.required}名`,
      `不要：${carpool.notRequired}名`,
      `未回答：${carpool.unanswered}名`,
    ]);
  }
  if (event.lunchEnabled && lunch) {
    sections.push([
      '■ 弁当注文',
      ...lunch.byType.flatMap((count, index) =>
        count > 0 ? [`${index + 1}番：${count}個`] : [],
      ),
      `合計：${lunch.total}個`,
    ]);
  }
  if (event.responseDeadline) {
    const deadline = new Date(event.responseDeadline);
    if (Number.isFinite(deadline.getTime())) {
      sections.push([
        `回答期限：${jstDate(deadline)}${timeFormat.format(deadline)}`,
      ]);
    }
  }
  return sections.map((lines) => lines.join('\n')).join('\n\n');
}
