// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../../src/client/App';
import { readMode, rememberMode } from '../../src/client/pages/Settings';
import type { EventDetail, Participant } from '../../src/shared/schemas';

const row: Participant = {
  memberId: 'm',
  name: '架空 太郎',
  grade: 2,
  furigana: null,
  attendance: 'present',
  carpool: 'required',
  lunchType: 1,
  version: 1,
  updatedAt: null,
  editable: true,
};
const evt: EventDetail = {
  id: 'e',
  title: '架空の予定',
  eventType: 'practice',
  eventDate: '2026-12-06',
  meetingTime: null,
  startTime: '09:00',
  endTime: '10:00',
  location: '架空公園',
  mapUrl: null,
  opponent: null,
  description: null,
  responseDeadline: '2026-12-06T00:00:00Z',
  carpoolEnabled: true,
  lunchEnabled: true,
  status: 'cancelled',
};
const summary = {
  eventId: 'e',
  eventDate: evt.eventDate,
  total: 2,
  present: 1,
  absent: 0,
  unanswered: 1,
  responseRate: 0.5,
  attendanceRate: 0.5,
  carpool: { required: 1, notRequired: 0, unanswered: 0 },
  lunch: { total: 1, byType: [1, 0, 0, 0, 0] },
};
const ok = (data: unknown) =>
  new Response(JSON.stringify({ success: true, data, error: null }));
let root: ReturnType<typeof createRoot>;
let host: HTMLElement;
const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
};
const mount = async (path: string) => {
  history.replaceState(null, '', path);
  await act(async () => {
    root.render(<App />);
    await settle();
  });
};
const pick = async (select: HTMLSelectElement, value: string) =>
  act(async () => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
  });
const click = async (label: string) => {
  const target = [...host.querySelectorAll('button')].find(
    (b) => b.textContent === label,
  );
  expect(target, `missing ${label}`).toBeTruthy();
  await act(async () => {
    target!.click();
    await settle();
  });
};
const select = (text: string) =>
  [...host.querySelectorAll('label')]
    .find((el) => el.firstChild?.textContent === text)
    ?.querySelector('select') as HTMLSelectElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  host = document.createElement('main');
  document.body.appendChild(host);
  root = createRoot(host);
  localStorage.clear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('shows the schedule, month changes, controls, filtered empty state and retries', async () => {
  const old = new Date('2026-11-30T15:30:00Z');
  vi.setSystemTime(old);
  const entries = [
    { ...evt, present: 0, absent: 0, unanswered: 2 },
    {
      ...evt,
      id: 'b',
      title: '二件目',
      eventType: 'other',
      status: 'scheduled',
      present: 0,
      absent: 0,
      unanswered: 1,
    },
  ];
  let unavailable = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      unavailable
        ? new Response('fail', { status: 500 })
        : ok({
            month: url.slice(-7),
            events: url.endsWith('2026-12') ? entries : [],
          }),
    ),
  );
  await mount('/');
  expect(host.textContent).toContain('架空の予定');
  await click('カレンダー');
  expect(host.querySelector('a[aria-label="6日 2件"]')).toBeTruthy();
  await pick(select('予定種別'), 'practice');
  expect(host.querySelector('a[aria-label="6日 1件"]')).toBeTruthy();
  await click('一覧');
  expect(host.textContent).not.toContain('二件目');
  await click('翌月');
  expect(host.textContent).toContain('対象の予定はありません');
  await click('前月');
  expect(host.textContent).toContain('架空の予定');
  unavailable = true;
  await click('翌月');
  expect(host.textContent).toContain('予定を取得できませんでした');
  unavailable = false;
  await click('再試行');
  await click('今月');
  expect(host.textContent).toContain('2026年12月');
});
it('renders event rows and summary, pins recovery until explicit dismissal, and filters', async () => {
  let fail = true;
  const fetcher = vi.fn(async (url: string, options?: RequestInit) => {
    if (options?.method === 'PATCH')
      return fail
        ? new Response(
            JSON.stringify({
              success: false,
              data: null,
              error: {
                code: 'VERSION_CONFLICT',
                message: 'conflict',
                details: null,
              },
            }),
            { status: 409 },
          )
        : ok({ ...row, eventId: 'e', version: 2, lunchType: 2 });
    if (url.endsWith('/participants'))
      return ok({
        eventId: 'e',
        eventDate: evt.eventDate,
        title: evt.title,
        participants: [row],
      });
    if (url.endsWith('/summary')) return ok(summary);
    return ok(evt);
  });
  vi.stubGlobal('fetch', fetcher);
  await mount('/events/e');
  expect(host.textContent).toContain('乗合希望者');
  expect(host.textContent).toContain('回答期限');
  await pick(select('弁当'), '2');
  expect(host.textContent).toContain('先に保存');
  await pick(select('出欠で絞り込み'), 'absent');
  expect(select('弁当')).toBeTruthy();
  await click('最新値を再取得');
  expect(host.textContent).toContain('最新値を取得しました');
  await click('確認を閉じる');
  expect(host.textContent).toContain('絞り込み結果はありません');
  await click('絞り込みをリセット');
  fail = false;
  await pick(select('弁当'), '2');
  expect(host.textContent).toContain('保存済み');
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  await act(async () => window.dispatchEvent(new Event('offline')));
  expect(select('出欠').disabled).toBe(true);
  expect(host.textContent).toContain('オフライン');
});
it('uses memory when storage is blocked and keeps navigation hints and settings', async () => {
  const spies = vi
    .spyOn(Storage.prototype, 'getItem')
    .mockImplementation(() => {
      throw new Error('storage disabled');
    });
  expect(readMode()).toBe('system');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('storage disabled');
  });
  expect(() => rememberMode('dark')).not.toThrow();
  await mount('/settings');
  await act(async () =>
    host.querySelector<HTMLInputElement>('input[value=dark]')!.click(),
  );
  expect(
    host.querySelector<HTMLInputElement>('input[value=dark]')!.checked,
  ).toBe(true);
  spies.mockRestore();
  await mount('/answers');
  expect(host.textContent).toContain('予定を選んでください');
});
