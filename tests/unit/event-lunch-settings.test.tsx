// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EventLunchSettings } from '../../src/client/components/EventLunchSettings';
import { api, Rejected } from '../../src/client/api/client';

const initial = {
  editAllowed: true,
  editBaseline: 'a'.repeat(64),
  refreshAllowed: false,
  menus: Array.from({ length: 5 }, (_, index) => ({
    menuNumber: index + 1,
    name: null,
    priceYen: null,
    description: null,
    enabled: true,
    imageUrl: null,
    orderedQuantity: 0,
    protectedOrderQuantity: index === 0 ? 2 : 0,
  })),
};
let host: HTMLElement;
let root: Root;
const load = vi.spyOn(api, 'eventLunchMenus');
const save = vi.spyOn(api, 'writeEventLunchMenus');
const onSaved = vi.fn();

const render = (locked: boolean) =>
  act(async () =>
    root.render(
      <EventLunchSettings
        eventId="event"
        initial={initial}
        online
        locked={locked}
        onSaved={onSaved}
      />,
    ),
  );
const namedInput = (label: string) => {
  const labelNode = [...host.querySelectorAll('label')].find(
    (item) => item.textContent?.trim() === label,
  );
  const input = labelNode?.control;
  expect(input).toBeInstanceOf(HTMLInputElement);
  return input as HTMLInputElement;
};
const update = (input: HTMLInputElement, value: string, isComposing = false) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )?.set?.call(input, value);
    input.dispatchEvent(
      new InputEvent('input', { bubbles: true, isComposing }),
    );
  });
const advance = () => act(async () => vi.advanceTimersByTimeAsync(500));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('section');
  document.body.appendChild(host);
  root = createRoot(host);
  save.mockReset().mockResolvedValue({ id: 'event' });
  load.mockReset();
  onSaved.mockReset();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('guards existing orders and confirms a price change before applying it', async () => {
  const menus = initial.menus.map((menu) =>
    menu.menuNumber === 1 ? { ...menu, priceYen: 500 } : menu,
  );
  load.mockResolvedValue({ ...initial, menus });
  await render(true);
  const price = namedInput('お弁当 #1 の価格');
  expect(price.readOnly).toBe(true);
  await render(false);
  expect(price.readOnly).toBe(false);
  const buttons = Array.from(host.querySelectorAll('button'));
  expect(
    buttons
      .find(
        (item) => item.getAttribute('aria-label') === 'お弁当 #1 の行を削除',
      )
      ?.getAttribute('aria-disabled'),
  ).toBe('true');
  await update(price, '500');
  await advance();
  expect(save).not.toHaveBeenCalled();
  const confirm = [...host.querySelectorAll('button')].find(
    (item) => item.textContent?.trim() === '価格変更を確定',
  );
  expect(confirm).toBeDefined();
  await act(async () => confirm?.click());
  expect(save).toHaveBeenCalledWith(
    'event',
    expect.objectContaining({
      inlineProtection: {
        removed: [],
        priceConfirmations: [{ menuNumber: 1, quantity: 2 }],
      },
    }),
  );
  expect(onSaved).toHaveBeenCalledWith({ ...initial, menus });
});

it('waits for IME completion and serializes the next draft against the read-back baseline', async () => {
  let resolveFirst: (value: { id: string }) => void = () => {};
  save.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveFirst = resolve;
      }),
  );
  const first = {
    ...initial,
    editBaseline: 'b'.repeat(64),
    menus: initial.menus.map((menu) =>
      menu.menuNumber === 1 ? { ...menu, name: '唐揚げ' } : menu,
    ),
  };
  const next = {
    ...first,
    editBaseline: 'c'.repeat(64),
    menus: first.menus.map((menu) =>
      menu.menuNumber === 2 ? { ...menu, name: 'おにぎり' } : menu,
    ),
  };
  load.mockResolvedValueOnce(first).mockResolvedValueOnce(next);
  await render(false);
  const name1 = namedInput('お弁当 #1 のメニュー名');
  const name2 = namedInput('お弁当 #2 のメニュー名');
  await act(async () =>
    name1.dispatchEvent(
      new CompositionEvent('compositionstart', { bubbles: true }),
    ),
  );
  await update(name1, '唐揚げ', true);
  await advance();
  expect(save).not.toHaveBeenCalled();
  await act(async () =>
    name1.dispatchEvent(
      new CompositionEvent('compositionend', { bubbles: true }),
    ),
  );
  await advance();
  expect(save).toHaveBeenCalledTimes(1);
  await update(name2, 'おにぎり');
  await advance();
  expect(save).toHaveBeenCalledTimes(1);
  await act(async () => resolveFirst({ id: 'event' }));
  await advance();
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[1][1]).toMatchObject({
    editBaseline: first.editBaseline,
    menus: expect.arrayContaining([
      expect.objectContaining({ menuNumber: 1, name: '唐揚げ' }),
      expect.objectContaining({ menuNumber: 2, name: 'おにぎり' }),
    ]),
  });
});

it('reloads conflicting data without applying draft changes before review', async () => {
  save.mockRejectedValueOnce(
    new Rejected('VERSION_CONFLICT', null, 'conflict'),
  );
  load.mockResolvedValueOnce({
    ...initial,
    editBaseline: 'd'.repeat(64),
    menus: initial.menus.map((menu) =>
      menu.menuNumber === 1 ? { ...menu, name: '他の管理者が登録' } : menu,
    ),
  });
  await render(false);
  await update(namedInput('お弁当 #1 のメニュー名'), '自分の下書き');
  await advance();
  expect(save).toHaveBeenCalledTimes(1);
  const reload = [...host.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === '最新の設定を読み込む',
  );
  expect(reload).toBeDefined();
  await act(async () => reload?.click());
  expect(namedInput('お弁当 #1 のメニュー名').value).toBe('自分の下書き');
  expect(host.textContent).toContain('他の管理者が登録');
  await advance();
  expect(save).toHaveBeenCalledTimes(1);
});

it('reuses a slot only after the server confirms its deletion', async () => {
  const removed = {
    ...initial,
    editBaseline: 'e'.repeat(64),
    menus: [
      ...initial.menus.map((menu) =>
        menu.menuNumber === 2 ? { ...menu, enabled: false } : menu,
      ),
      { ...initial.menus[1], menuNumber: 6 },
    ],
  };
  load.mockResolvedValueOnce(removed);
  await render(false);
  const deleteSecond = host.querySelector<HTMLButtonElement>(
    'button[aria-label="お弁当 #2 の行を削除"]',
  );
  const add = [...host.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === 'お弁当の行を追加',
  );
  expect(deleteSecond).toBeDefined();
  expect(add).toBeDefined();
  await act(async () => deleteSecond?.click());
  await act(async () => add?.click());
  expect(host.textContent).not.toContain('お弁当 #2 のメニュー名');
  expect(namedInput('お弁当 #6 のメニュー名')).toBeInstanceOf(HTMLInputElement);
  await advance();
  expect(save.mock.calls[0][1]).toMatchObject({
    inlineProtection: { removed: [2], priceConfirmations: [] },
    menus: expect.arrayContaining([
      expect.objectContaining({ menuNumber: 2, enabled: false }),
      expect.objectContaining({ menuNumber: 6, enabled: true }),
    ]),
  });
  await act(async () => add?.click());
  expect(namedInput('お弁当 #2 のメニュー名')).toBeInstanceOf(HTMLInputElement);
});
