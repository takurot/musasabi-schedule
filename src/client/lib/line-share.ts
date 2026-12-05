import type { LunchMenu } from '../../shared/lunch-menu';
import type { EventDetail, Summary } from '../../shared/schemas';
import {
  attendanceBreakdown,
  attendanceBreakdownKeys,
  carpoolBreakdown,
  carpoolBreakdownKeys,
} from '../../shared/answer-counts';
import { attendanceLabels, carpoolLabels } from '../../shared/answer-options';

type ShareEvent = Pick<
  EventDetail,
  | 'eventDate'
  | 'title'
  | 'meetingTime'
  | 'endTime'
  | 'status'
  | 'location'
  | 'responseDeadline'
  | 'carpoolEnabled'
  | 'lunchEnabled'
>;
type ShareTotals = Pick<
  Summary,
  'present' | 'late' | 'early' | 'absent' | 'unanswered' | 'carpool' | 'lunch'
>;

type ShareChoices = {
  menus: readonly Pick<
    LunchMenu,
    'menuNumber' | 'enabled' | 'name' | 'priceYen'
  >[];
  now: number;
};

export function eventResponseState(
  event: Pick<
    ShareEvent,
    'status' | 'eventDate' | 'endTime' | 'responseDeadline'
  >,
  now: number,
): 'open' | 'deadline' | 'finished' | 'cancelled' {
  if (event.status !== 'scheduled') return event.status;
  const end = Date.parse(
    `${event.eventDate}T${event.endTime ? `${event.endTime}:00` : '23:59:59'}+09:00`,
  );
  if (!Number.isFinite(end) || now >= end) return 'finished';
  if (
    event.responseDeadline !== null &&
    !(now < Date.parse(event.responseDeadline))
  )
    return 'deadline';
  return 'open';
}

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
  choices?: ShareChoices,
): string {
  const date = jstDate(new Date(`${event.eventDate}T00:00:00+09:00`));
  const header = [`【${date}${event.title}】`];
  if (event.meetingTime)
    header.push(`集合時間：${event.meetingTime.replace(/^0(?=\d:)/, '')}`);
  if (event.location) header.push(`集合場所：${event.location}`);
  const attendance = attendanceBreakdown(totals);
  const sections = [
    header,
    [
      '■ 出欠状況',
      ...attendanceBreakdownKeys.map(
        (key) => `${attendanceLabels[key]}：${attendance[key]}名`,
      ),
    ],
  ];
  const { carpool, lunch } = totals;
  if (event.carpoolEnabled && carpool) {
    const rides = carpoolBreakdown(carpool);
    sections.push([
      '■ 車の乗合',
      ...carpoolBreakdownKeys.map(
        (key) => `${carpoolLabels[key]}：${rides[key]}名`,
      ),
    ]);
  }
  if (event.lunchEnabled && lunch) {
    const valid =
      choices && eventResponseState(event, choices.now) === 'open'
        ? choices.menus.filter(({ enabled }) => enabled)
        : [];
    const choiceLabels = valid.map(({ menuNumber, name }) =>
      name ? `${menuNumber}番（${name}）` : `${menuNumber}番`,
    );
    const orderedMenus = lunch.pricing?.menus ?? choices?.menus ?? [];
    const pendingPrice = [
      ...new Set([
        ...valid
          .filter(({ priceYen }) => priceYen === null)
          .map(({ menuNumber }) => menuNumber),
        ...orderedMenus
          .filter(
            ({ menuNumber, priceYen }) =>
              priceYen === null && (lunch.byType[menuNumber - 1] ?? 0) > 0,
          )
          .map(({ menuNumber }) => menuNumber),
      ]),
    ]
      .sort((a, b) => a - b)
      .map((number) => `${number}番`);
    sections.push([
      '■ 弁当注文',
      ...lunch.byType.flatMap((count, index) =>
        count > 0 ? [`${index + 1}番：${count}個`] : [],
      ),
      `合計：${lunch.total}個`,
      ...(choiceLabels.length
        ? [`${choiceLabels.join('、')}から選んで回答してください。`]
        : []),
      ...(pendingPrice.length ? [`価格未定：${pendingPrice.join('、')}`] : []),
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
