import { useEffect, useRef, useState } from 'react';
import {
  VStack,
  HStack,
  Layout,
  LayoutContent,
} from '@astryxdesign/core/Layout';
import { Text, Heading } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { Link } from '@astryxdesign/core/Link';
import { List, ListItem } from '@astryxdesign/core/List';
import { currentMonth, moveMonth, validMonth } from '../../shared/jst';
import type { MonthlyEvent } from '../../shared/schemas';
import { api } from '../api/client';
import { useResource } from '../hooks/useResource';

export const eventKindLabels: Record<string, string> = {
  practice: '練習',
  practice_game: '練習試合',
  official_game: '公式戦',
  other: 'その他',
};
const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
const dayLabel = (date: string) =>
  `${Number(date.slice(5, 7))}月${Number(date.slice(8))}日（${weekdays[new Date(`${date}T00:00:00Z`).getUTCDay()]}）`;
const eventPath = (id: string, day?: string, kind = 'all') => {
  const path = `/events/${encodeURIComponent(id)}`;
  return day ? `${path}?${new URLSearchParams({ day, kind })}` : path;
};
const links =
  'min-h-tap rounded-lg text-primary focus-visible:outline-2 focus-visible:outline-accent';
const noticeLabels = {
  event_created: '＋ 予定を登録しました',
  event_changed: '↻ 予定が変更されました',
  event_cancelled: '⦸ 予定が中止されました',
  attendance_due: '◷ 回答期限が近づいています',
  deadline_reached: '◷ 回答期限になりました',
  carpool_due: '◷ 乗合の回答が必要です',
  lunch_confirmed: '✓ 弁当注文を締め切りました',
};
const noticeTime = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function Notifications({ teamId }: { teamId?: string }) {
  const { data, failed, retry } = useResource(teamId ?? '', api.notifications);
  return (
    <section aria-labelledby="team-notifications">
      <VStack gap={2}>
        <Heading level={2} id="team-notifications">
          チームの通知
        </Heading>
        {failed ? (
          <VStack gap={2}>
            <p
              role="alert"
              className="bg-schedule-danger-surface p-2 text-schedule-danger"
            >
              ⦸ 通知を取得できませんでした
            </p>
            <Button label="通知を再試行" onClick={retry} />
          </VStack>
        ) : !data ? (
          <output role="status">通知を読み込み中…</output>
        ) : data.entries.length ? (
          <List
            aria-label="最近の通知"
            density="compact"
            className="max-h-64 overflow-y-auto"
          >
            {data.entries.map((entry, index) => (
              <ListItem
                key={`${entry.eventId}:${entry.kind}:${entry.createdAt}:${index}`}
                label={
                  <Link
                    display="block"
                    hasUnderline
                    className="min-h-tap content-center focus-visible:outline-2 focus-visible:outline-accent"
                    href={eventPath(entry.eventId)}
                  >
                    {noticeLabels[entry.kind]} · {entry.title}
                  </Link>
                }
                description={
                  <Text type="supporting">
                    <time dateTime={entry.createdAt}>
                      {noticeTime.format(new Date(entry.createdAt))}
                    </time>
                    {entry.count !== null && ` · 未回答 ${entry.count}人`}
                  </Text>
                }
              />
            ))}
          </List>
        ) : (
          <Text>最近の通知はありません</Text>
        )}
      </VStack>
    </section>
  );
}

const statusLabels = { scheduled: '予定', cancelled: '中止', finished: '終了' };

function EventRows({
  events,
  day,
  kind,
}: {
  events: MonthlyEvent[];
  day?: string;
  kind: string;
}) {
  return (
    <List density="compact" edge="flush" hasDividers aria-label="予定一覧">
      {events.map((event) => (
        <ListItem
          key={event.id}
          label={
            <a
              className={`grid min-w-0 content-center grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 p-2 md:grid-cols-[auto_minmax(0,1fr)_auto] md:items-start ${links}`}
              href={eventPath(event.id, day, kind)}
            >
              <Text color="secondary">{event.startTime ?? '時刻未定'}</Text>
              <VStack gap={1} className="min-w-0">
                <Text
                  weight="semibold"
                  className="wrap-anywhere text-accent underline underline-offset-2"
                >
                  {event.title}
                </Text>
                <Text type="supporting" className="wrap-anywhere">
                  {eventKindLabels[event.eventType] ?? event.eventType}
                  {' ・ '}
                  {event.location || '場所未定'}
                  {' ・ '}
                  <strong
                    className={
                      event.status === 'cancelled'
                        ? 'text-schedule-danger'
                        : undefined
                    }
                  >
                    {statusLabels[event.status]}
                  </strong>
                </Text>
              </VStack>
              <Text type="supporting" className="col-start-2 md:col-start-auto">
                出席 {event.present} ／ 欠席 {event.absent} ／ 未回答{' '}
                {event.unanswered}
              </Text>
            </a>
          }
        />
      ))}
    </List>
  );
}

function EventList({
  events,
  date,
  kind,
}: {
  events: MonthlyEvent[];
  date?: string;
  kind: string;
}) {
  if (date) return <EventRows events={events} day={date} kind={kind} />;

  const byDate = new Map<string, MonthlyEvent[]>();
  for (const event of events) {
    const day = byDate.get(event.eventDate);
    if (day) day.push(event);
    else byDate.set(event.eventDate, [event]);
  }
  return (
    <VStack gap={3}>
      {[...byDate].map(([day, rows]) => (
        <section key={day} aria-labelledby={`schedule-${day}`}>
          <Heading
            level={2}
            id={`schedule-${day}`}
            className="border-b border-border bg-surface px-2 py-1"
          >
            <time dateTime={day}>{dayLabel(day)}</time>
          </Heading>
          <EventRows events={rows} kind={kind} />
        </section>
      ))}
    </VStack>
  );
}
function CalendarGrid({
  month,
  events,
  kind,
}: {
  month: string;
  events: MonthlyEvent[];
  kind: string;
}) {
  const first = new Date(`${month}-01T00:00:00Z`);
  const days =
    new Date(`${moveMonth(month, 1)}-01T00:00:00Z`).getTime() - first.getTime();
  return (
    <ol
      aria-label="月間カレンダー"
      className="grid grid-cols-4 gap-1 min-[26rem]:grid-cols-7"
    >
      {weekdays.map((d) => (
        <li
          key={d}
          className="hidden text-center text-secondary min-[26rem]:block"
        >
          {d}
        </li>
      ))}
      {Array.from({ length: first.getUTCDay() }, (_, i) => (
        <li
          aria-hidden="true"
          key={`blank-${i}`}
          className="hidden min-[26rem]:block"
        />
      ))}
      {Array.from({ length: days / 86400000 }, (_, i) => {
        const day = i + 1,
          date = `${month}-${String(day).padStart(2, '0')}`,
          entries = events.filter((e) => e.eventDate === date);
        const weekday = weekdays[(first.getUTCDay() + i) % 7];
        const path =
          entries.length === 1
            ? eventPath(entries[0].id, date, kind)
            : `/schedule/${date}?type=${encodeURIComponent(kind)}`;
        return (
          <li key={day} className="min-w-0 text-center">
            {entries.length ? (
              <a
                aria-label={`${day}日 ${entries.length}件`}
                href={path}
                className={`grid min-w-tap content-center border border-border bg-surface ${links}`}
              >
                {day}
                <small className="min-[26rem]:hidden">{weekday}</small>
                <small>{entries.length}件</small>
              </a>
            ) : (
              <p className="grid min-h-tap content-center">
                {day}
                <small className="min-[26rem]:hidden">{weekday}</small>
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
const scheduleViews = [
  { label: '一覧', icon: 'menu', calendar: false },
  { label: 'カレンダー', icon: 'calendar', calendar: true },
] as const;

export function Dashboard({
  date,
  teamId,
  canManage = false,
}: {
  date?: string;
  teamId?: string;
  canManage?: boolean;
}) {
  const [month, setMonth] = useState(() => {
    const requested = new URLSearchParams(location.search).get('month');
    return (
      date?.slice(0, 7) ??
      (requested && validMonth(requested) ? requested : currentMonth())
    );
  });
  const [calendar, setCalendar] = useState(false);
  const [kind, setKind] = useState(() => {
    const requested = new URLSearchParams(location.search).get('type') ?? 'all';
    return Object.hasOwn(eventKindLabels, requested) ? requested : 'all';
  });
  const heading = useRef<HTMLHeadingElement>(null);
  const { data, failed, retry } = useResource(month, api.month);
  const unfilteredEvents = data?.events.filter(
    (event) => !date || event.eventDate === date,
  );
  const events =
    unfilteredEvents?.filter(
      (event) => kind === 'all' || event.eventType === kind,
    ) ?? [];
  const emptyMessage =
    data && events.length === 0
      ? unfilteredEvents?.length
        ? '絞り込み条件に一致する予定はありません'
        : date
          ? 'この日の予定はありません'
          : 'この月の予定はありません'
      : undefined;
  useEffect(() => {
    if (date) heading.current?.focus();
  }, [date]);

  const createPath = date
    ? `/admin/events/new?${new URLSearchParams({ date, kind })}`
    : '/admin/events/new';
  const monthPath = `/?${new URLSearchParams({ month, type: kind })}`;

  return (
    <Layout>
      <LayoutContent padding={0}>
        <VStack gap={4}>
          <Heading level={1} ref={heading} tabIndex={date ? -1 : undefined}>
            {date ? dayLabel(date) + 'の予定' : '月間予定'}
          </Heading>
          {date ? (
            <a
              href={monthPath}
              className="flex min-h-tap items-center rounded-lg text-accent focus-visible:outline-2 focus-visible:outline-accent"
            >
              月間予定に戻る
            </a>
          ) : (
            <HStack gap={2} vAlign="center" wrap="wrap">
              <HStack
                as="section"
                aria-label="表示する月"
                gap={2}
                vAlign="center"
              >
                <Button
                  label="前月"
                  isDisabled={month === '0001-01'}
                  onClick={() => setMonth((m) => moveMonth(m, -1))}
                />
                <Text className="whitespace-nowrap">
                  {month.slice(0, 4)}年{Number(month.slice(5))}月
                </Text>
                <Button
                  label="翌月"
                  isDisabled={month === '9999-12'}
                  onClick={() => setMonth((m) => moveMonth(m, 1))}
                />
              </HStack>
              <Button label="今月" onClick={() => setMonth(currentMonth())} />
              <Button
                label="月間集計"
                href="/reports"
                variant="ghost"
                className="md:ms-auto"
              />
            </HStack>
          )}
          <section aria-label={date ? '日別の予定' : '月間の予定'}>
            <VStack gap={3}>
              <HStack
                gap={2}
                vAlign="center"
                wrap="wrap"
                className="empty:hidden"
              >
                {!date && (
                  <>
                    <HStack role="group" aria-label="予定の表示形式" gap={1}>
                      {scheduleViews.map((view) => {
                        const selected = calendar === view.calendar;
                        return (
                          <Button
                            key={view.label}
                            label={view.label}
                            icon={<Icon icon={view.icon} />}
                            tooltip={view.label}
                            isIconOnly
                            aria-pressed={selected}
                            variant={selected ? 'primary' : 'secondary'}
                            className={`min-h-tap min-w-tap ${selected ? 'ring-2 ring-current ring-inset' : ''}`}
                            onClick={() => setCalendar(view.calendar)}
                          />
                        );
                      })}
                    </HStack>
                    <label className="flex flex-wrap items-center gap-2">
                      予定種別
                      <select
                        className="min-h-tap max-w-full rounded-lg border border-border bg-surface p-2 text-primary"
                        value={kind}
                        onChange={(e) => setKind(e.target.value)}
                      >
                        <option value="all">すべて</option>
                        {Object.entries(eventKindLabels).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
                {emptyMessage && (
                  <Text as="p" color="secondary">
                    {emptyMessage}
                  </Text>
                )}
                {canManage && (
                  <Button
                    label="予定を登録"
                    variant="primary"
                    href={createPath}
                    className="md:ms-auto"
                  />
                )}
              </HStack>
              {!date && <Notifications teamId={teamId} />}
              {failed ? (
                <section role="alert">
                  <Text>予定を取得できませんでした</Text>
                  <Button label="再試行" onClick={retry} />
                </section>
              ) : !data ? (
                <p role="status">予定を読み込み中…</p>
              ) : calendar ? (
                <CalendarGrid month={month} events={events} kind={kind} />
              ) : events.length > 0 ? (
                <EventList events={events} date={date} kind={kind} />
              ) : null}
            </VStack>
          </section>
        </VStack>
      </LayoutContent>
    </Layout>
  );
}
