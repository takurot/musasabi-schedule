// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Dashboard } from '../../src/client/pages/Dashboard';

const openEvent = {
  id: 'open',
  title: '回答受付中の架空予定',
  eventType: 'practice',
  eventDate: '2026-12-11',
  startTime: null,
  endTime: null,
  meetingTime: null,
  location: null,
  mapUrl: null,
  opponent: null,
  description: null,
  responseDeadline: null,
  carpoolEnabled: true,
  lunchEnabled: true,
  status: 'scheduled',
  present: 1,
  absent: 0,
  unanswered: 2,
  myUnanswered: 1,
  myCarpoolUnanswered: 1,
  responseOpen: true,
};
const closedEvent = {
  ...openEvent,
  id: 'closed',
  title: '回答期限後の架空予定',
  responseOpen: false,
};
const priorEvent = {
  ...openEvent,
  id: 'legacy',
  title: '旧応答形式の架空予定',
  responseOpen: undefined,
};
const entry = {
  kind: 'attendance_due',
  title: '別月の架空予定',
  eventId: 'some/encoded',
  createdAt: '2026-12-01T19:04:00.000Z',
  count: 2,
};
const team = 'synthetic-team';
const success = (data: unknown) =>
  Response.json({ success: true, data, error: null });
let host: HTMLElement;
let root: Root;

const render = (date?: string, canManage = false) =>
  act(async () =>
    root.render(<Dashboard date={date} teamId={team} canManage={canManage} />),
  );
const click = (label: string) =>
  act(async () => {
    const button = [...host.querySelectorAll('button')].find(
      (node) =>
        node.textContent?.trim() === label ||
        node.getAttribute('aria-label') === label,
    );
    expect(button, label).toBeDefined();
    button!.click();
  });
const fetchWithFeed = (
  feed: () => Response,
  events: unknown[] = [openEvent, closedEvent, priorEvent],
) => {
  const fetcher = vi.fn(async (path: string) => {
    if (path === '/api/notifications') return feed();
    const url = new URL(path, 'https://fixture.test');
    if (url.pathname !== '/api/events')
      return new Response(null, { status: 404 });
    return success({
      month: url.searchParams.get('month'),
      events,
    });
  });
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
};
const row = (id: string) =>
  host.querySelector(`a[href="/events/${id}"]`)?.closest('li');

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal('CSS', { escape: (value: string) => value });
  host = document.createElement('section');
  document.body.appendChild(host);
  root = createRoot(host);
  localStorage.setItem(
    `musasabi-device:${team}`,
    JSON.stringify({
      childIds: ['test-child'],
      pin: true,
      only: true,
      operator: '',
    }),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  localStorage.clear();
  history.replaceState(null, '', '/');
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('keeps notices and team counts while ignoring old child preferences', async () => {
  const fetcher = fetchWithFeed(() => success({ entries: [entry] }));
  await render();
  expect(host.textContent).toContain('チームの通知');
  const notice = host.querySelector('a[href="/events/some%2Fencoded"]');
  expect(notice?.textContent).toContain('回答期限が近づいています');
  expect(notice?.textContent).toContain(entry.title);
  const item = notice?.closest('li');
  expect(item?.textContent).toContain('未回答 2人');
  const created = item?.querySelector('time');
  expect(created?.dateTime).toBe(entry.createdAt);
  expect(created?.textContent).toContain('12/2 04:04');
  expect(row('open')?.textContent).toContain('出席 1 ／ 欠席 0 ／ 未回答 2');
  expect(host.textContent).not.toContain('自分の子供');
  expect(host.querySelector('a[href="/reports"]')?.textContent).toBe(
    '月間集計',
  );
  await click('翌月');
  const hits = fetcher.mock.calls.map(([path]) => path);
  expect(hits.filter((path) => path === '/api/notifications')).toHaveLength(1);
  expect(hits.filter((path) => path.startsWith('/api/events?'))).toHaveLength(
    2,
  );
  expect(hits.some((path) => path.includes('children'))).toBe(false);
  expect(host.querySelector('a[href="/events/some%2Fencoded"]')).not.toBeNull();
});

it('keeps the schedule visible and retries only the failed notifications', async () => {
  let attempts = 0;
  const fetcher = fetchWithFeed(() =>
    ++attempts === 1
      ? new Response(null, { status: 503 })
      : success({ entries: [] }),
  );
  await render();
  expect(host.textContent).toContain('通知を取得できませんでした');
  expect(row('open')?.textContent).toContain(openEvent.title);
  await click('通知を再試行');
  expect(host.textContent).toContain('最近の通知はありません');
  expect(row('open')?.textContent).toContain(openEvent.title);
  expect(
    fetcher.mock.calls.filter(([path]) => path.startsWith('/api/events?')),
  ).toHaveLength(1);
});

it('keeps single- and multi-event calendar links and ordinary team counts', async () => {
  vi.setSystemTime(new Date('2026-12-01T00:00:00Z'));
  fetchWithFeed(
    () => success({ entries: [] }),
    [
      openEvent,
      { ...closedEvent, eventDate: '2026-12-12' },
      { ...priorEvent, eventDate: '2026-12-13' },
      { ...openEvent, id: 'second' },
    ],
  );
  await render();
  await click('カレンダー');
  const calendar = host.querySelector('ol[aria-label="月間カレンダー"]')!;
  const multi = calendar.querySelector(
    'a[href="/schedule/2026-12-11?type=all"]',
  );
  expect(multi?.getAttribute('aria-label')).toBe('11日 2件');
  expect(calendar.textContent).not.toContain('自分の子供');
  expect(
    calendar.querySelector('a[aria-label="12日 1件"]')?.getAttribute('href'),
  ).toBe('/events/closed?day=2026-12-12&kind=all');
});

it('groups and follows each of 100 monthly rows without dropping same-time entries', async () => {
  vi.setSystemTime(new Date('2026-12-01T00:00:00Z'));
  const events = Array.from({ length: 100 }, (_, index) => ({
    ...openEvent,
    id: `day-${index}`,
    eventDate: index < 50 ? '2026-12-11' : '2026-12-12',
    startTime: index === 0 ? null : '09:00',
  }));
  fetchWithFeed(() => success({ entries: [] }), events);
  await render();
  const headlines = [...host.querySelectorAll('h2 time')].map(
    (h) => h.textContent,
  );
  expect(headlines).toEqual(['12月11日（金）', '12月12日（土）']);
  const rows = [...host.querySelectorAll('a[href^="/events/day-"]')];
  expect(rows).toHaveLength(100);
  expect(rows.map((entry) => entry.getAttribute('href'))).toEqual(
    events.map((event) => `/events/${event.id}`),
  );
  expect(rows[0].textContent).toContain('時刻未定');
});

it('focuses the date heading and keeps the selected kind in daily navigation', async () => {
  history.replaceState(null, '', '/schedule/2026-12-11?type=practice');
  fetchWithFeed(
    () => success({ entries: [] }),
    [
      openEvent,
      closedEvent,
      { ...priorEvent, eventType: 'other' },
      { ...priorEvent, id: 'next-day', eventDate: '2026-12-12' },
    ],
  );
  await render('2026-12-11');
  const headline = host.querySelector('h1');
  expect(headline?.textContent).toBe('12月11日（金）の予定');
  expect(document.activeElement).toBe(headline);
  const back = [...host.querySelectorAll('a')].find(
    (entry) => entry.textContent === '月間予定に戻る',
  );
  expect(back?.getAttribute('href')).toBe('/?month=2026-12&type=practice');
  const rows = [...host.querySelectorAll('a[href^="/events/"]')];
  expect(rows.map((entry) => entry.getAttribute('href'))).toEqual([
    '/events/open?day=2026-12-11&kind=practice',
    '/events/closed?day=2026-12-11&kind=practice',
  ]);
});

it('keeps registration with empty results and distinguishes an empty filter', async () => {
  history.replaceState(null, '', '/?month=2026-12&type=other');
  fetchWithFeed(() => success({ entries: [] }), [openEvent]);
  await render(undefined, true);
  const results = host.querySelector('section[aria-label="月間の予定"]');
  const create = 'a[href="/admin/events/new"]';
  expect(results?.textContent).toContain(
    '絞り込み条件に一致する予定はありません',
  );
  expect(results?.querySelector(create)?.textContent).toBe('予定を登録');
  expect(host.querySelectorAll(create)).toHaveLength(1);

  await click('カレンダー');
  expect(results?.querySelector(create)?.textContent).toBe('予定を登録');
  expect(results?.textContent).toContain(
    '絞り込み条件に一致する予定はありません',
  );
});

it('offers a single registration action in an empty day with the selected date and kind', async () => {
  history.replaceState(null, '', '/schedule/2026-12-11?type=practice');
  fetchWithFeed(() => success({ entries: [] }), []);
  await render('2026-12-11', true);
  const results = host.querySelector('section[aria-label="日別の予定"]');
  expect(results?.textContent).toContain('この日の予定はありません');
  const actions = [...host.querySelectorAll('a')].filter(
    (link) => link.textContent === '予定を登録',
  );
  expect(actions).toHaveLength(1);
  expect(results?.contains(actions[0])).toBe(true);
  expect(actions[0].getAttribute('href')).toBe(
    '/admin/events/new?date=2026-12-11&kind=practice',
  );
});
