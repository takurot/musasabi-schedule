// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../../src/client/App';

const catalog = '/api/lunch-menus';
const menuPath = `${catalog}/1`;
const imagePath = `${menuPath}/image`;
const imageUrl = `${imagePath}?v=${'a'.repeat(64)}`;
const replacementUrl = `${imagePath}?v=${'b'.repeat(64)}`;
const slots = Array.from({ length: 5 }, (_, index) => ({
  menuNumber: index + 1,
  name: index === 0 ? '架空弁当' : null,
  priceYen: null,
  description: null,
  enabled: true,
  imageUrl: index === 0 ? imageUrl : null,
}));
const ok = (data: unknown) =>
  Response.json({ success: true, data, error: null });
let root: Root;
let host: HTMLElement;
const nativeDialog =
  typeof HTMLDialogElement.prototype.showModal === 'function';

const render = async (
  role: 'admin' | 'general',
  route = '/admin/lunch-menus',
) => {
  history.replaceState(null, '', route);
  const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
    if (path === '/api/me') return ok({ teamId: 'fixture-team', role });
    if (path === catalog) return ok({ menus: slots });
    if (path === menuPath && options?.method === 'PATCH')
      return ok({ ...slots[0], ...JSON.parse(String(options.body)) });
    if (path === imagePath && options?.method === 'PUT')
      return ok({ ...slots[0], imageUrl: replacementUrl });
    if (path === imagePath && options?.method === 'DELETE')
      return ok({ ...slots[0], imageUrl: null });
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', fetcher);
  await act(async () => root.render(<App />));
  return fetcher;
};

const click = (text: string) =>
  act(async () => {
    const button = [...document.querySelectorAll('button')].find(
      (node) =>
        node.textContent?.trim() === text ||
        node.getAttribute('aria-label') === text,
    );
    expect(button, text).toBeDefined();
    button!.click();
  });

const fill = (text: string, value: string) =>
  act(async () => {
    const field = [
      ...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
        'input, textarea',
      ),
    ].find((node) =>
      [...(node.labels ?? [])].some((label) =>
        label.textContent?.includes(text),
      ),
    );
    expect(field, text).toBeDefined();
    const target =
      field instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement
        : HTMLInputElement;
    Object.getOwnPropertyDescriptor(target.prototype, 'value')!.set!.call(
      field,
      value,
    );
    field!.dispatchEvent(new Event('input', { bubbles: true }));
  });

const pickFile = (file: File) =>
  act(async () => {
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [file],
    });
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });

beforeEach(() => {
  if (!nativeDialog) {
    Object.defineProperties(HTMLDialogElement.prototype, {
      showModal: {
        configurable: true,
        value(this: HTMLDialogElement) {
          this.open = true;
        },
      },
      close: {
        configurable: true,
        value(this: HTMLDialogElement) {
          this.open = false;
        },
      },
    });
  }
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
  if (!nativeDialog) {
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  }
  host.remove();
  history.replaceState(null, '', '/');
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('links the menu page from settings and keeps the route admin-only', async () => {
  await render('admin', '/admin/settings');
  expect(
    host.querySelector('a[href="/admin/lunch-menus"]')?.textContent,
  ).toContain('弁当メニュー管理');
  await act(async () => root.render(null));
  const fetcher = await render('general');
  expect(host.textContent).toContain('管理権限が必要です');
  expect(fetcher.mock.calls.map(([path]) => path)).not.toContain(catalog);
});

it('lists all fixed slots and distinguishes missing price, invalid price, and zero yen', async () => {
  const fetcher = await render('admin');
  expect(host.textContent).toContain('弁当メニュー管理');
  for (const { menuNumber } of slots) {
    expect(host.textContent).toContain(`メニュー${menuNumber}を編集`);
  }
  expect(host.textContent).toContain('価格未設定');
  await click('メニュー1を編集');
  await fill('価格（円）', '1.5');
  await click('設定を保存');
  expect(document.body.textContent).toContain(
    '価格は0〜999999999の整数で入力してください',
  );
  expect(fetcher.mock.calls.some(([path]) => path === menuPath)).toBe(false);
  await fill('メニュー名', '新しい架空弁当');
  await fill('価格（円）', '0');
  await fill('説明', '試験用の説明');
  await act(async () =>
    document.querySelector<HTMLInputElement>('input[type=checkbox]')!.click(),
  );
  await click('設定を保存');
  const [, options] = fetcher.mock.calls.find(([path]) => path === menuPath)!;
  expect(options?.method).toBe('PATCH');
  expect(JSON.parse(String(options?.body))).toEqual({
    name: '新しい架空弁当',
    priceYen: 0,
    description: '試験用の説明',
    enabled: false,
  });
  expect(host.textContent).toContain('0円');
  expect(document.body.textContent).toContain('メニュー設定を保存しました');
});

it('rejects unsupported files and changes the image independently of unsaved menu edits', async () => {
  const fetcher = await render('admin');
  await click('メニュー1を編集');
  await fill('メニュー名', '保存前の編集内容');
  await pickFile(new File(['not PNG'], 'image.svg', { type: 'image/svg+xml' }));
  await pickFile(
    new File([new Uint8Array(1_048_577)], 'large.png', { type: 'image/png' }),
  );
  expect(fetcher.mock.calls.some(([path]) => path === imagePath)).toBe(false);
  const image = new File(['fixture'], 'menu.png', { type: 'image/png' });
  await pickFile(image);
  await click('画像を保存');
  const [, upload] = fetcher.mock.calls.find(([path]) => path === imagePath)!;
  expect(upload?.method).toBe('PUT');
  expect(upload?.body).toBe(image);
  expect(new Headers(upload?.headers).get('Content-Type')).toBe('image/png');
  expect(document.querySelector(`img[src="${replacementUrl}"]`)).not.toBeNull();
  expect(
    [...document.querySelectorAll('input')].some(
      (input) => input.value === '保存前の編集内容',
    ),
  ).toBe(true);
  await click('画像を削除');
  expect(
    fetcher.mock.calls.find(
      ([path, options]) => path === imagePath && options?.method === 'DELETE',
    ),
  ).toBeDefined();
  expect(document.querySelector(`img[src="${replacementUrl}"]`)).toBeNull();
  expect(document.body.textContent).toContain('画像を削除しました');
  expect(fetcher.mock.calls.some(([path]) => path === menuPath)).toBe(false);
});
