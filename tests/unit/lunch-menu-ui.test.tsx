// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../../src/client/App';

const legacyRoute = '/admin/lunch-menus';
let root: Root;
let host: HTMLElement;

const render = async (role: 'admin' | 'general', route = legacyRoute) => {
  history.replaceState(null, '', route);
  const fetcher = vi.fn(async (path: string) => {
    if (path === '/api/me')
      return Response.json({
        success: true,
        data: { teamId: 'fixture-team', role },
        error: null,
      });
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', fetcher);
  await act(async () => root.render(<App />));
  return fetcher;
};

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
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  history.replaceState(null, '', '/');
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('omits the team-wide lunch editor from admin settings', async () => {
  const fetcher = await render('admin', '/admin/settings');
  expect(host.querySelector('h1')?.textContent).toBe('設定');
  expect(host.querySelector(`a[href="${legacyRoute}"]`)).toBeNull();
  expect(
    fetcher.mock.calls.some(([path]) => path.startsWith('/api/lunch-menus')),
  ).toBe(false);
});

it('guides admins from old bookmarks to the event list without opening a team menu', async () => {
  const fetcher = await render('admin');
  expect(host.querySelector('h1')?.textContent).toBe(
    '弁当は予定から編集できます',
  );
  const link = [...host.querySelectorAll('a')].find(
    (item) => item.textContent?.trim() === '月間予定に戻る',
  );
  expect(link?.getAttribute('href')).toBe('/');
  expect(host.querySelector('input[type=file]')).toBeNull();
  expect(
    fetcher.mock.calls.some(([path]) => path.startsWith('/api/lunch-menus')),
  ).toBe(false);
});

it('keeps the legacy management route behind the admin guard', async () => {
  const fetcher = await render('general');
  expect(host.textContent).toContain('管理権限が必要です');
  expect(host.textContent).not.toContain('弁当は予定から編集できます');
  expect(
    fetcher.mock.calls.some(([path]) => path.startsWith('/api/lunch-menus')),
  ).toBe(false);
});
