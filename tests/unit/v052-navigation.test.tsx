// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../../src/client/App';

const { failRender } = vi.hoisted(() => ({ failRender: vi.fn(() => false) }));
vi.mock('../../src/client/pages/Dashboard', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../src/client/pages/Dashboard')>();
  return {
    ...actual,
    Dashboard: (...props: Parameters<typeof actual.Dashboard>) => {
      if (failRender()) throw new Error('架空の描画エラー');
      return <actual.Dashboard {...props[0]} />;
    },
  };
});

let root: Root;
let host: HTMLElement;
const onUncaughtError = vi.fn();
const onCaughtError = vi.fn();
const ok = (data: unknown) =>
  new Response(JSON.stringify({ success: true, data, error: null }));

function authenticatedAs(role: 'admin' | 'general') {
  const requests = vi.fn(async (path: string) => {
    const session = { teamId: 'fixture-team', role };
    if (path === '/api/me') return ok(session);
    if (path === '/api/account/teams')
      return ok({ teams: [{ ...session, teamName: '架空チーム' }] });
    const month = new URL(path, location.origin).searchParams.get('month');
    if (path.startsWith('/api/reports/monthly?'))
      return ok({ month, members: [] });
    if (path.startsWith('/api/events?')) return ok({ month, events: [] });
    throw new Error(`Unexpected request: ${path}`);
  });
  vi.stubGlobal('fetch', requests);
  return requests;
}

async function open(path: string) {
  history.replaceState(null, '', path);
  await act(async () => root.render(<App />));
}

function link(label: string) {
  return [...host.querySelectorAll('a')].find(
    (element) => element.textContent?.trim() === label,
  );
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  vi.setSystemTime(new Date('2026-12-12T00:00:00Z'));
  failRender.mockReset();
  onCaughtError.mockClear();
  onUncaughtError.mockClear();
  host = document.createElement('section');
  document.body.appendChild(host);
  root = createRoot(host, { onCaughtError, onUncaughtError });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(['admin', 'general'] as const)(
  'opens the selected report month in the schedule as %s',
  async (role) => {
    authenticatedAs(role);
    await open('/reports');
    const previousMonth = [...host.querySelectorAll('button')].find(
      (element) => element.textContent === '前月',
    );
    await act(async () => previousMonth!.click());
    expect(link('この月の予定を開く')?.getAttribute('href')).toBe(
      '/?month=2026-11',
    );
    expect(host.querySelector('a[href="/summary"]')).toBeNull();
  },
);

it.each([
  '/report',
  '/event/123',
  '/admin/unknown',
  '/schedule/2026-12-01/extra',
])(
  'offers a path home from an unknown route %s without loading a schedule',
  async (path) => {
    const requests = authenticatedAs('general');
    await open(path);
    expect(host.querySelector('h1')?.textContent).toMatch(
      /404.*見つかりません/,
    );
    expect(link('ホームに戻る')?.getAttribute('href')).toBe('/');
    expect(
      requests.mock.calls.some(([url]) => url.startsWith('/api/events?')),
    ).toBe(false);
  },
);

it('preserves the permission message for a known admin route', async () => {
  authenticatedAs('general');
  await open('/admin/members');
  expect(host.querySelector('h1')?.textContent).toBe('管理権限が必要です');
});

it.each(['/answers', '/summary'])(
  'directs old route %s to the schedule',
  async (path) => {
    authenticatedAs('general');
    await open(path);
    expect(host.querySelector('h1')?.textContent).toBe('予定を選んでください');
    expect(link('ホームに戻る')?.getAttribute('href')).toBe('/');
  },
);

it('returns a signed-in user from the login URL to the schedule', async () => {
  authenticatedAs('general');
  await open('/login?month=2026-11');
  expect(location.pathname).toBe('/');
  expect(location.search).toBe('?month=2026-11');
  expect(host.querySelector('h1')?.textContent).toContain('月間予定');
});

it('renders recovery controls when a page throws during rendering', async () => {
  authenticatedAs('general');
  failRender.mockReturnValue(true);
  await open('/');
  expect(onUncaughtError).not.toHaveBeenCalled();
  expect(onCaughtError).toHaveBeenCalled();
  const recovery = host.querySelector('section[role="alert"]');
  expect(recovery?.querySelector('h1')?.textContent).toBe(
    '画面を表示できませんでした',
  );
  expect(recovery?.querySelector('button')?.textContent).toBe('再読み込み');
  expect(link('ホームに戻る')?.getAttribute('href')).toBe('/');
});
