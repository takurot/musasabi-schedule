// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EventLunchDialog } from '../../src/client/components/EventLunchDialog';
import { ScheduleFormDialog } from '../../src/client/components/ScheduleFormDialog';
import { api, Rejected } from '../../src/client/api/client';

let root: Root;
let host: HTMLElement;
let dialogWasPolyfilled: boolean;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('CSS', {
    escape: (value: string) =>
      value.replace(/[^A-Za-z0-9_-]/g, (symbol) => '\\' + symbol),
  });
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  dialogWasPolyfilled = !HTMLDialogElement.prototype.showModal;
  if (dialogWasPolyfilled)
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
  host = document.createElement('section');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  if (dialogWasPolyfilled) {
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const render = (element: ReactNode) => act(async () => root.render(element));
const button = (text: string | RegExp) =>
  [...host.querySelectorAll('button')].find((candidate) => {
    const label = candidate.textContent?.trim() ?? '';
    return typeof text === 'string' ? text === label : text.test(label);
  });
const click = (text: string | RegExp) =>
  act(async () => {
    const target = button(text);
    if (!target) throw new Error('Button not found: ' + text);
    target.click();
  });
const submit = () =>
  act(async () => {
    host
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
const input = (label: string) =>
  [...host.querySelectorAll('input')].find((candidate) =>
    [...(candidate.labels ?? [])].some((item) =>
      item.textContent?.includes(label),
    ),
  )!;
const fill = (label: string, value: string) =>
  act(async () => {
    const field = input(label);
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });

it('guards a busy form and dismisses an unchanged form directly when ready', async () => {
  const dismiss = vi.fn();
  const mount = (busy: boolean) =>
    render(
      <ScheduleFormDialog
        title="予定登録"
        dismiss={dismiss}
        busy={busy}
        dirty={false}
      >
        {(cancel) => <button onClick={cancel}>キャンセル</button>}
      </ScheduleFormDialog>,
    );
  await mount(true);
  await click('キャンセル');
  expect(dismiss).not.toHaveBeenCalled();
  expect(host.querySelector('[role=alert]')).toBeNull();
  await mount(false);
  await click('キャンセル');
  expect(dismiss).toHaveBeenCalledOnce();
});

it('restores editor focus and input after continuing, then discards only on confirmation', async () => {
  const dismiss = vi.fn();
  await render(
    <ScheduleFormDialog title="予定登録" dismiss={dismiss} busy={false} dirty>
      {(cancel) => (
        <>
          <input aria-label="予定名" defaultValue="架空の練習" />
          <button onClick={cancel}>キャンセル</button>
        </>
      )}
    </ScheduleFormDialog>,
  );
  const draft = host.querySelector('input')!;
  draft.focus();
  await click('キャンセル');
  expect(document.activeElement).toBe(button('編集を続ける'));
  expect(host.textContent).toContain('未保存の変更を破棄しますか？');
  await click('編集を続ける');
  expect(dismiss).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(draft);
  expect(draft.value).toBe('架空の練習');
  await click('キャンセル');
  await click('破棄する');
  expect(dismiss).toHaveBeenCalledOnce();
});

const initialMenu = {
  editAllowed: true,
  editBaseline: 'a'.repeat(64),
  refreshAllowed: false,
  menus: Array.from({ length: 5 }, (_, index) => ({
    menuNumber: index + 1,
    enabled: true,
    name: null,
    priceYen: null,
    description: null,
    imageUrl: null,
    orderedQuantity: index === 0 ? 2 : 0,
  })),
};

async function renderLunch(
  overrides: Partial<Awaited<ReturnType<typeof api.eventLunchMenus>>> = {},
) {
  const dismiss = vi.fn();
  const onSaved = vi.fn();
  const write = vi
    .spyOn(api, 'writeEventLunchMenus')
    .mockResolvedValue({ id: 'fixture-event' });
  await render(
    <EventLunchDialog
      eventId="fixture-event"
      initial={{ ...initialMenu, ...overrides }}
      dismiss={dismiss}
      onSaved={onSaved}
    />,
  );
  return { dismiss, onSaved, write };
}

it.each([{ editAllowed: false }, { editBaseline: undefined }])(
  'rejects saving a read-only or unversioned menu in the dialog (%o)',
  async (overrides) => {
    const { write, dismiss } = await renderLunch(overrides);
    if (overrides.editAllowed === false) {
      expect(button('弁当を保存')).toBeUndefined();
    } else {
      expect(button('弁当を保存')?.getAttribute('aria-disabled')).toBe('true');
    }
    await submit();
    expect(write).not.toHaveBeenCalled();
    await click('キャンセル');
    expect(dismiss).toHaveBeenCalledWith(false);
  },
);

it('does not write an unchanged menu and also prevents an invalid price submission', async () => {
  const { write, dismiss } = await renderLunch();
  await submit();
  expect(write).not.toHaveBeenCalled();
  expect(dismiss).toHaveBeenCalledWith(false);
  await click(/^番号1 /);
  await fill('価格（円・任意）', 'abc');
  await submit();
  expect(host.querySelector('output')?.textContent).toContain('番号1');
  expect(write).not.toHaveBeenCalled();
});

it('requires fresh confirmation after the price changes and submits the last confirmed price', async () => {
  const { write, onSaved } = await renderLunch();
  await click(/^番号1 /);
  await fill('価格（円・任意）', '500');
  await submit();
  expect(host.textContent).toContain('番号1の価格を変更しますか？');
  expect(write).not.toHaveBeenCalled();
  await click('価格変更を取り消す');
  expect(button('価格変更を確定')).toBeUndefined();
  await submit();
  await fill('価格（円・任意）', '550');
  expect(button('価格変更を確定')).toBeUndefined();
  await submit();
  await click('価格変更を確定');
  expect(write).toHaveBeenCalledOnce();
  expect(write).toHaveBeenCalledWith('fixture-event', {
    editBaseline: initialMenu.editBaseline,
    menus: expect.arrayContaining([
      expect.objectContaining({ menuNumber: 1, priceYen: 550 }),
    ]),
  });
  expect(onSaved).toHaveBeenCalledOnce();
});

it('retries a known rejection and suppresses duplicate submits while the retry is pending', async () => {
  const { write, onSaved, dismiss } = await renderLunch();
  write.mockRejectedValueOnce(
    new Rejected('VALIDATION_ERROR', null, '項目を確認してください'),
  );
  await click(/^番号1 /);
  await fill('メニュー名（任意）', '架空の弁当');
  await submit();
  expect(host.querySelector('output')?.textContent).toBe(
    '項目を確認してください',
  );
  expect(input('メニュー名（任意）').value).toBe('架空の弁当');
  let resolveRetry!: (result: { id: string }) => void;
  write.mockReturnValueOnce(
    new Promise((resolve) => {
      resolveRetry = resolve;
    }),
  );
  await submit();
  await submit();
  await click('キャンセル');
  expect(write).toHaveBeenCalledTimes(2);
  expect(dismiss).not.toHaveBeenCalled();
  await act(async () => resolveRetry({ id: 'fixture-event' }));
  expect(onSaved).toHaveBeenCalledOnce();
});

it.each([
  [
    new Rejected('VERSION_CONFLICT', null, '競合'),
    '弁当の設定が変更されました',
  ],
  [new Error('network interrupted'), '保存結果を確認できません'],
])(
  'keeps the draft and requests a menu refresh after an uncertain save (%s)',
  async (cause, message) => {
    const { write, dismiss } = await renderLunch();
    write.mockRejectedValueOnce(cause);
    await click(/^番号1 /);
    await fill('メニュー名（任意）', '架空の弁当');
    await submit();
    expect(host.querySelector('output')?.textContent).toContain(message);
    expect(input('メニュー名（任意）').value).toBe('架空の弁当');
    expect(button('弁当を保存')?.getAttribute('aria-disabled')).toBe('true');
    await submit();
    expect(write).toHaveBeenCalledOnce();
    await click('キャンセル');
    await click('破棄する');
    expect(dismiss).toHaveBeenCalledWith(true);
  },
);
