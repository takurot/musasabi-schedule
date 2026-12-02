// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { writeDevice } from '../../src/client/hooks/device-settings';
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

const render = () => act(async () => root.render(<Dashboard teamId={team} />));
const click = (label: string) =>
  act(async () => {
    const button = [...host.querySelectorAll('button')].find(
      (node) => node.textContent?.trim() === label,
    );
    expect(button, label).toBeDefined();
    button!.click();
  });
const fetchWithFeed = (
  feed: () => Response,
  events = [openEvent, closedEvent, priorEvent],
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
  writeDevice(team, {
    childIds: ['test-child'],
    pin: true,
    only: false,
    operator: '',
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('keeps notices across month navigation and only highlights child answers for open events', async () => {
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
  expect(row('open')?.textContent).toContain('自分の子供の出欠未回答 1人');
  expect(row('open')?.textContent).toContain('自分の子供の乗合未回答 1人');
  expect(row('closed')?.textContent).not.toContain('自分の子供');
  expect(row('legacy')?.textContent).not.toContain('自分の子供');
  await click('翌月');
  const hits = fetcher.mock.calls.map(([path]) => path);
  expect(hits.filter((path) => path === '/api/notifications')).toHaveLength(1);
  expect(
    hits.filter(
      (path) =>
        path.startsWith('/api/events?') && path.includes('children=test-child'),
    ),
  ).toHaveLength(2);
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

it('marks days with actionable child replies and preserves single- and multi-event links', async () => {
  vi.setSystemTime(new Date('2026-12-01T00:00:00Z'));
  fetchWithFeed(
    () => success({ entries: [] }),
    [
      openEvent,
      { ...closedEvent, eventDate: '2026-12-12' },
      { ...priorEvent, eventDate: '2026-12-13' },
      {
        ...openEvent,
        id: 'ride-only',
        eventDate: '2026-12-14',
        myUnanswered: 0,
      },
      { ...openEvent, id: 'second', myCarpoolUnanswered: 0 },
    ],
  );
  await render();
  await click('カレンダー');
  const calendar = host.querySelector('ol[aria-label="月間カレンダー"]')!;
  const multi = calendar.querySelector(
    'a[href="/schedule/2026-12-11?type=all"]',
  );
  expect(multi?.getAttribute('aria-label')).toBe(
    '11日 2件 自分の子供に未回答あり',
  );
  expect(multi?.textContent).toContain('◷ 未回答');
  expect(multi?.textContent?.match(/未回答/g)).toHaveLength(1);
  const ride = calendar.querySelector('a[href="/events/ride-only"]');
  expect(ride?.getAttribute('aria-label')).toBe(
    '14日 1件 自分の子供に未回答あり',
  );
  expect(ride?.textContent).toContain('◷ 未回答');
  expect(
    calendar
      .querySelector('a[href="/events/closed"]')
      ?.getAttribute('aria-label'),
  ).toBe('12日 1件');
  expect(
    calendar
      .querySelector('a[href="/events/legacy"]')
      ?.getAttribute('aria-label'),
  ).toBe('13日 1件');
});
