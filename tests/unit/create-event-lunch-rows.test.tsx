// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { api } from '../../src/client/api/client';
import { ScheduleRegistration } from '../../src/client/pages/ManageEvent';

it('adds and removes lunch rows while submitting stable sequential numbers', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('CSS', { escape: (value: string) => value });
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const madeDialogStub = !HTMLDialogElement.prototype.showModal;
  if (madeDialogStub)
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
  const host = document.createElement('section');
  document.body.appendChild(host);
  const root = createRoot(host);
  const write = vi
    .spyOn(api, 'writeEvent')
    .mockResolvedValue({ id: 'fixture' });
  const onSaved = vi.fn();
  const numbers = () =>
    [...host.querySelectorAll<HTMLInputElement>('input[type=checkbox]')]
      .flatMap((input) =>
        [...(input.labels ?? [])].map((label) => label.textContent ?? ''),
      )
      .filter((label) => /^#[1-7]$/.test(label));
  const button = (label: string) =>
    [...host.querySelectorAll('button')].find(
      (candidate) =>
        candidate.getAttribute('aria-label') === label ||
        candidate.textContent?.trim() === label,
    )!;
  const click = (label: string) => act(async () => button(label).click());
  const add = 'お弁当の行を追加';
  try {
    await act(async () =>
      root.render(
        <ScheduleRegistration
          date="2026-12-09"
          dismiss={vi.fn()}
          onSaved={onSaved}
        />,
      ),
    );
    expect(numbers()).toEqual(['#1', '#2', '#3', '#4', '#5']);
    await click(add);
    await click(add);
    expect(numbers()).toEqual(['#1', '#2', '#3', '#4', '#5', '#6', '#7']);
    expect(button(add).getAttribute('aria-disabled')).toBe('true');
    await click('お弁当 #6 の行を削除');
    expect(numbers()).toEqual(['#1', '#2', '#3', '#4', '#5', '#7']);
    await click(add);
    expect(numbers()).toEqual(['#1', '#2', '#3', '#4', '#5', '#6', '#7']);
    await click('お弁当 #7 の行を削除');
    await click('お弁当 #4 の行を削除');
    expect(numbers()).toEqual(['#1', '#2', '#3', '#5', '#6']);
    const title = [...host.querySelectorAll('input')].find((input) =>
      [...(input.labels ?? [])].some((label) =>
        label.textContent?.includes('予定名'),
      ),
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(title, '架空の練習');
      title.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('予定を保存');
    expect(write).toHaveBeenCalledOnce();
    expect(
      write.mock.calls[0][0].eventLunchMenus?.map((menu) => [
        menu.menuNumber,
        menu.enabled,
      ]),
    ).toEqual([
      [1, true],
      [2, true],
      [3, true],
      [4, false],
      [5, true],
      [6, true],
    ]);
    expect(onSaved).toHaveBeenCalledWith('fixture', '2026-12-09');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    if (madeDialogStub) {
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
