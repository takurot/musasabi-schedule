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
import { List, ListItem } from '@astryxdesign/core/List';
import {
  attendanceBreakdown,
  attendanceBreakdownKeys,
} from '../../shared/answer-counts';
import { attendanceLabels } from '../../shared/answer-options';
import { eventTypeLabels, isEventType } from '../../shared/event-input';
import {
  currentDate,
  currentMonth,
  moveMonth,
  validMonth,
} from '../../shared/jst';
import type { MonthlyEvent } from '../../shared/schemas';
import { api } from '../api/client';
import { HomeLink } from '../components/HomeLink';
import { useResource } from '../hooks/useResource';
import { isJapaneseHoliday } from '../lib/japanese-holidays';
import { scheduleReturn } from '../lib/schedule-return';
import { ScheduleRegistration } from './ManageEvent';

const readCreationMonth = (date: string) =>
  date ? api.month(date.slice(0, 7)) : Promise.resolve(null);

const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
const dayLabel = (date: string) =>
  `${Number(date.slice(5, 7))}月${Number(date.slice(8))}日（${weekdays[new Date(`${date}T00:00:00Z`).getUTCDay()]}）`;
const eventPath = (
  id: string,
  day?: string,
  kind = 'all',
  monthlyReturn?: URLSearchParams,
) => {
  const params = new URLSearchParams(monthlyReturn);
  if (day) {
    params.set('day', day);
    params.set('kind', kind);
  }
  const path = `/events/${encodeURIComponent(id)}`;
  const query = params.toString();
  return query ? `${path}?${query}` : path;
};

function scheduleDay(date: string, today: string) {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const holiday = isJapaneseHoliday(date);
  const current = date === today ? 'date' : undefined;
  let background;
  if (current) background = 'bg-schedule-success-surface';
  else if (holiday || weekday === 0) background = 'bg-schedule-holiday';
  else if (weekday === 6) background = 'bg-schedule-saturday';
  return { current, holiday, background } as const;
}
const links =
  'min-h-tap rounded-lg text-primary focus-visible:outline-2 focus-visible:outline-accent';
const statusLabels = { scheduled: '予定', cancelled: '中止', finished: '終了' };

function attendanceLine(event: MonthlyEvent) {
  const counts = attendanceBreakdown(event);
  return attendanceBreakdownKeys
    .filter(
      (key) => !((key === 'late' || key === 'early') && counts[key] === 0),
    )
    .map((key) => `${attendanceLabels[key]} ${counts[key]}`)
    .join(' ／ ');
}

function EventRows({
  events,
  day,
  kind,
  monthlyReturn,
}: {
  events: MonthlyEvent[];
  day?: string;
  kind: string;
  monthlyReturn?: URLSearchParams;
}) {
  return (
    <List density="compact" edge="flush" hasDividers aria-label="予定一覧">
      {events.map((event) => (
        <ListItem
          key={event.id}
          label={
            <a
              className={`grid min-w-0 content-center grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 p-2 md:grid-cols-[auto_minmax(0,1fr)_auto] md:items-start ${links}`}
              href={eventPath(event.id, day, kind, monthlyReturn)}
            >
              <Text color="secondary" className="whitespace-nowrap">
                {day
                  ? (event.startTime ?? '時刻未定')
                  : event.meetingTime
                    ? `集合 ${event.meetingTime}`
                    : '集合未定'}
              </Text>
              <VStack gap={1} className="min-w-0">
                <Text
                  weight="semibold"
                  className="wrap-anywhere text-accent underline underline-offset-2"
                >
                  {event.title}
                </Text>
                <Text type="supporting" className="wrap-anywhere">
                  {isEventType(event.eventType)
                    ? eventTypeLabels[event.eventType]
                    : event.eventType}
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
                <Text type="supporting" className="wrap-anywhere">
                  当番：{event.dutySurname ?? '-'}
                </Text>
              </VStack>
              <Text type="supporting" className="col-start-2 md:col-start-auto">
                {attendanceLine(event)}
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
  today,
  monthlyReturn,
}: {
  events: MonthlyEvent[];
  date?: string;
  kind: string;
  today: string;
  monthlyReturn?: URLSearchParams;
}) {
  if (date)
    return (
      <EventRows
        events={events}
        day={date}
        kind={kind}
        monthlyReturn={monthlyReturn}
      />
    );

  const byDate = new Map<string, MonthlyEvent[]>();
  for (const event of events) {
    const day = byDate.get(event.eventDate);
    if (day) day.push(event);
    else byDate.set(event.eventDate, [event]);
  }
  return (
    <VStack gap={3}>
      {[...byDate].map(([day, rows]) => {
        const { current, holiday, background } = scheduleDay(day, today);
        return (
          <section key={day} aria-labelledby={`schedule-${day}`}>
            <Heading
              level={2}
              id={`schedule-${day}`}
              aria-current={current}
              className={`border-b border-border px-2 py-1 ${background ?? 'bg-surface'}`}
            >
              <time dateTime={day}>{dayLabel(day)}</time>
              {holiday && ' 祝日'}
              {current && (
                <small className="ms-2" aria-hidden="true">
                  今日
                </small>
              )}
            </Heading>
            <EventRows
              events={rows}
              kind={kind}
              monthlyReturn={monthlyReturn}
            />
          </section>
        );
      })}
    </VStack>
  );
}
function CalendarGrid({
  month,
  events,
  kind,
  today,
  monthlyReturn,
}: {
  month: string;
  events: MonthlyEvent[];
  kind: string;
  today: string;
  monthlyReturn: URLSearchParams;
}) {
  const first = new Date(`${month}-01T00:00:00Z`);
  const days =
    new Date(`${moveMonth(month, 1)}-01T00:00:00Z`).getTime() - first.getTime();
  return (
    <ol
      aria-label="月間カレンダー"
      className="-mx-1 grid grid-cols-7 gap-y-1 min-[22rem]:mx-0 min-[22rem]:gap-x-1"
    >
      {weekdays.map((d) => (
        <li key={d} className="text-center text-secondary">
          {d}
        </li>
      ))}
      {Array.from({ length: first.getUTCDay() }, (_, i) => (
        <li aria-hidden="true" key={`blank-${i}`} />
      ))}
      {Array.from({ length: days / 86400000 }, (_, i) => {
        const day = i + 1,
          date = `${month}-${String(day).padStart(2, '0')}`,
          entries = events.filter((e) => e.eventDate === date);
        const path =
          entries.length === 1
            ? eventPath(entries[0].id, date, kind, monthlyReturn)
            : `/schedule/${date}?${monthlyReturn}`;
        const { current, holiday, background } = scheduleDay(date, today);
        const label = (
          <>
            <time dateTime={date}>
              {day}
              {holiday && (
                <>
                  <small aria-hidden="true">祝</small>
                  <small className="sr-only"> 祝日</small>
                </>
              )}
            </time>
            {current && <small aria-hidden="true">今日</small>}
          </>
        );
        return (
          <li key={day} className="min-w-0 text-center">
            {entries.length ? (
              <a
                aria-label={`${day}日${holiday ? ' 祝日' : ''} ${entries.length}件`}
                aria-current={current}
                href={path}
                className={`grid h-full content-center border border-border ${background ?? 'bg-surface'} ${links}`}
              >
                {label}
                <small>{entries.length}件</small>
              </a>
            ) : (
              <p
                aria-current={current}
                className={`grid h-full min-h-tap content-center rounded-lg ${background ?? ''}`}
              >
                {label}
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
  teamName,
  teamNameFailed,
  retryTeamName,
  canManage = false,
}: {
  date?: string;
  teamName?: string;
  teamNameFailed?: boolean;
  retryTeamName?: () => void;
  canManage?: boolean;
}) {
  const [month, setMonth] = useState(() => {
    const requested = new URLSearchParams(location.search).get('month');
    return (
      date?.slice(0, 7) ??
      (requested && validMonth(requested) ? requested : currentMonth())
    );
  });
  const [calendar, setCalendar] = useState(
    () =>
      !date && new URLSearchParams(location.search).get('view') === 'calendar',
  );
  const [today, setToday] = useState(currentDate);
  useEffect(() => {
    let timer: number | undefined;
    const refresh = () => {
      window.clearTimeout(timer);
      const now = new Date();
      const date = currentDate(now);
      setToday(date);
      const midnight = Date.parse(`${date}T00:00:00+09:00`) + 86_400_000;
      timer = window.setTimeout(refresh, midnight - now.getTime());
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  const [kind, setKind] = useState(() => {
    const requested = new URLSearchParams(location.search).get('type') ?? 'all';
    return isEventType(requested) ? requested : 'all';
  });
  const heading = useRef<HTMLHeadingElement>(null);
  const { data, failed, retry } = useResource(month, api.month, {
    retainOnRetry: true,
  });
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

  const [registering, setRegistering] = useState(false);
  const [createdEventPath, setCreatedEventPath] = useState<string>();
  const [pendingCreation, setPendingCreation] = useState<string>();
  const creationReadback = useResource(
    pendingCreation ?? '',
    readCreationMonth,
  );
  const displayedMonth = new URLSearchParams({
    month,
    type: kind,
    ...(calendar && { view: 'calendar' }),
  });
  const monthlyReturn = date
    ? scheduleReturn(new URLSearchParams(location.search))
    : displayedMonth;

  return (
    <Layout>
      <LayoutContent padding={0}>
        <VStack gap={4}>
          <Heading
            level={1}
            ref={heading}
            tabIndex={date ? -1 : undefined}
            className="wrap-anywhere"
          >
            {date
              ? dayLabel(date) + 'の予定'
              : teamName
                ? teamName + ' 月間予定'
                : '月間予定'}
          </Heading>
          {!date && teamNameFailed && (
            <Button
              label="チーム名を再取得"
              variant="ghost"
              onClick={retryTeamName}
            />
          )}
          {date ? (
            <HomeLink
              href={`/?${monthlyReturn ?? displayedMonth}`}
              label={monthlyReturn ? '戻る' : undefined}
            />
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
                        {Object.entries(eventTypeLabels).map(([k, label]) => (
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
                    aria-haspopup="dialog"
                    isDisabled={!!pendingCreation && !creationReadback.data}
                    onClick={() => {
                      setRegistering(true);
                      setCreatedEventPath(undefined);
                      setPendingCreation(undefined);
                    }}
                    className="md:ms-auto"
                  />
                )}
              </HStack>
              {pendingCreation && (
                <section aria-label="予定登録の確認">
                  {creationReadback.failed ? (
                    <>
                      <p role="alert">登録先の予定を取得できませんでした。</p>
                      <Button
                        label="登録先の予定を再取得"
                        onClick={creationReadback.retry}
                      />
                    </>
                  ) : creationReadback.data ? (
                    <p role="status">
                      保存結果は未確認です。再登録の前に
                      <a
                        href={`/schedule/${pendingCreation}`}
                        className={links}
                      >
                        {dayLabel(pendingCreation)}の予定
                      </a>
                      を確認してください。
                    </p>
                  ) : (
                    <p role="status">登録先の予定を取得しています…</p>
                  )}
                </section>
              )}
              {createdEventPath && (
                <p role="status">
                  予定を登録しました。{' '}
                  <a href={createdEventPath} className={links}>
                    登録した予定を開く
                  </a>
                </p>
              )}
              {failed ? (
                <section role="alert">
                  <Text>予定を取得できませんでした</Text>
                  <Button label="再試行" onClick={retry} />
                </section>
              ) : !data ? (
                <p role="status">予定を読み込み中…</p>
              ) : calendar ? (
                <CalendarGrid
                  month={month}
                  events={events}
                  kind={kind}
                  today={today}
                  monthlyReturn={displayedMonth}
                />
              ) : events.length > 0 ? (
                <EventList
                  events={events}
                  date={date}
                  kind={kind}
                  today={today}
                  monthlyReturn={monthlyReturn}
                />
              ) : null}
            </VStack>
          </section>
          {registering && (
            <ScheduleRegistration
              date={date}
              dismiss={(pendingDate) => {
                setRegistering(false);
                if (pendingDate) {
                  setPendingCreation(pendingDate);
                  retry();
                }
              }}
              onSaved={(id, savedDate) => {
                const savedMonth = savedDate.slice(0, 7);
                setRegistering(false);
                const savedReturn = new URLSearchParams(
                  monthlyReturn ?? displayedMonth,
                );
                savedReturn.set('month', savedMonth);
                setCreatedEventPath(eventPath(id, date, kind, savedReturn));
                if (!date && savedMonth !== month) setMonth(savedMonth);
                else retry();
              }}
            />
          )}
        </VStack>
      </LayoutContent>
    </Layout>
  );
}
