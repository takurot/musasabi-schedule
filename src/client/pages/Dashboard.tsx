import { useState, useEffect, useCallback } from 'react';
import { readDevice } from '../hooks/device-settings';
import {
  VStack,
  HStack,
  Layout,
  LayoutContent,
} from '@astryxdesign/core/Layout';
import { Text, Heading } from '@astryxdesign/core/Text';
import { Card } from '@astryxdesign/core/Card';
import { Button } from '@astryxdesign/core/Button';
import { Link } from '@astryxdesign/core/Link';
import { List, ListItem } from '@astryxdesign/core/List';
import { currentMonth, moveMonth } from '../../shared/jst';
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
  `${Number(date.slice(5, 7))}月${Number(date.slice(8))}日`;
const eventPath = (id: string) => `/events/${encodeURIComponent(id)}`;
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

const hasChildUnanswered = (event: MonthlyEvent) =>
  event.status === 'scheduled' &&
  event.responseOpen === true &&
  ((event.myUnanswered ?? 0) > 0 || (event.myCarpoolUnanswered ?? 0) > 0);

function EventList({ events }: { events: MonthlyEvent[] }) {
  return (
    <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      {events.map((e) => (
        <li key={e.id}>
          <Card>
            <VStack gap={2}>
              <a
                className={`flex items-center font-semibold ${links}`}
                href={eventPath(e.id)}
              >
                {e.title}
              </a>
              <Text>
                {dayLabel(e.eventDate)} {e.startTime ?? '時刻未定'} {e.location}
              </Text>
              <Text>
                {eventKindLabels[e.eventType] ?? e.eventType} ・{' '}
                {e.status === 'cancelled'
                  ? '⦸ 中止'
                  : e.status === 'finished'
                    ? '✓ 終了'
                    : '◷ 予定'}
              </Text>
              <Text>
                出席 {e.present} ／ 欠席 {e.absent} ／ 未回答 {e.unanswered}
              </Text>
              {hasChildUnanswered(e) && (
                <p className="bg-schedule-danger-surface p-2 text-schedule-danger">
                  ◷ 自分の子供の
                  {e.myUnanswered ? `出欠未回答 ${e.myUnanswered}人` : ''}
                  {e.myUnanswered && e.myCarpoolUnanswered
                    ? ' ／ 自分の子供の'
                    : ''}
                  {e.myCarpoolUnanswered
                    ? `乗合未回答 ${e.myCarpoolUnanswered}人`
                    : ''}
                </p>
              )}
            </VStack>
          </Card>
        </li>
      ))}
    </ul>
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
        const pendingChildReply = entries.some(hasChildUnanswered);
        const path =
          entries.length === 1
            ? eventPath(entries[0].id)
            : `/schedule/${date}?type=${encodeURIComponent(kind)}`;
        return (
          <li key={day} className="min-w-0 text-center">
            {entries.length ? (
              <a
                aria-label={`${day}日 ${entries.length}件${pendingChildReply ? ' 自分の子供に未回答あり' : ''}`}
                href={path}
                className={`grid min-w-tap content-center border border-border bg-surface ${links}`}
              >
                {day}
                <small className="min-[26rem]:hidden">{weekday}</small>
                <small>{entries.length}件</small>
                {pendingChildReply && (
                  <small
                    aria-hidden="true"
                    className="rounded-sm bg-schedule-danger-surface px-1 text-schedule-danger"
                  >
                    ◷ 未回答
                  </small>
                )}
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
export function Dashboard({
  date,
  teamId,
}: {
  date?: string;
  teamId?: string;
}) {
  const [month, setMonth] = useState(date?.slice(0, 7) ?? currentMonth);
  const [calendar, setCalendar] = useState(false);
  const [kind, setKind] = useState(
    new URLSearchParams(location.search).get('type') ?? 'all',
  );
  const load = useCallback(
    (month: string) => api.month(month, readDevice(teamId).childIds),
    [teamId],
  );
  const { data, failed, retry } = useResource(month, load);
  const events =
    data?.events.filter(
      (e) =>
        (!date || e.eventDate === date) &&
        (kind === 'all' || e.eventType === kind),
    ) ?? [];
  const redirect = date && events.length === 1 ? eventPath(events[0].id) : null;
  useEffect(() => {
    if (redirect) location.replace(redirect);
  }, [redirect]);
  return (
    <Layout>
      <LayoutContent>
        <VStack gap={4}>
          <Heading level={1}>
            {date ? dayLabel(date) + 'の予定' : '月間予定'}
          </Heading>
          {!date && <Notifications teamId={teamId} />}
          {date ? (
            <a href="/" className={links}>
              月間予定に戻る
            </a>
          ) : (
            <>
              <HStack gap={2} wrap="wrap">
                <Button
                  label="前月"
                  onClick={() => setMonth((m) => moveMonth(m, -1))}
                />
                <Text>
                  {month.slice(0, 4)}年{Number(month.slice(5))}月
                </Text>
                <Button
                  label="翌月"
                  onClick={() => setMonth((m) => moveMonth(m, 1))}
                />
                <Button label="今月" onClick={() => setMonth(currentMonth())} />
              </HStack>
              <HStack gap={2} wrap="wrap">
                <Button
                  label="一覧"
                  variant={!calendar ? 'primary' : 'secondary'}
                  onClick={() => setCalendar(false)}
                />
                <Button
                  label="カレンダー"
                  variant={calendar ? 'primary' : 'secondary'}
                  onClick={() => setCalendar(true)}
                />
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
              </HStack>
            </>
          )}
          {failed ? (
            <section role="alert">
              <Text>予定を取得できませんでした</Text>
              <Button label="再試行" onClick={retry} />
            </section>
          ) : !data || redirect ? (
            <p role="status">予定を読み込み中…</p>
          ) : (
            <>
              {events.length === 0 && <Text>対象の予定はありません</Text>}
              {calendar ? (
                <CalendarGrid month={month} events={events} kind={kind} />
              ) : (
                <EventList events={events} />
              )}
            </>
          )}
        </VStack>
      </LayoutContent>
    </Layout>
  );
}
