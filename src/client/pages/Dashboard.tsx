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
        const path =
          entries.length === 1
            ? eventPath(entries[0].id)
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
