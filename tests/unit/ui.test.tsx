// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../../src/client/App';
import { readMode, rememberMode } from '../../src/client/components/ThemeMenu';
import type {
  AnswerPatch,
  EventDetail,
  Participant,
} from '../../src/shared/schemas';
import { defaultLunchMenuNumbers } from '../../src/shared/lunch-menu';

const row: Participant = {
  memberId: 'm',
  name: '架空 太郎',
  grade: 2,
  furigana: null,
  attendance: 'present',
  carpool: 'required',
  lunchType: 1,
  lunchQuantity: 1,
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
const hasShowModal =
  typeof HTMLDialogElement.prototype.showModal === 'function';
const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
};
const mount = async (path: string) => {
  history.replaceState(null, '', path);
  const fetcher = globalThis.fetch;
  vi.stubGlobal(
    'fetch',
    async (input: RequestInfo | URL, options?: RequestInit) => {
      if (input === '/api/me')
        return ok({ teamId: 'fixture-team', role: 'admin' });
      if (input === '/api/account/teams')
        return ok({
          teams: [
            { teamId: 'fixture-team', teamName: '架空チーム', role: 'admin' },
          ],
        });
      if (input === '/api/events/e/lunch-menus') {
        return ok({
          menus: defaultLunchMenuNumbers.map((menuNumber) => ({
            menuNumber,
            name: null,
            priceYen: null,
            description: null,
            enabled: true,
            imageUrl: null,
            orderedQuantity: 0,
          })),
          refreshAllowed: false,
          editAllowed: true,
        });
      }
      return fetcher(input, options);
    },
  );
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
const click = async (label: string | RegExp) => {
  const target = [...host.querySelectorAll('button')].find((button) =>
    [button.getAttribute('aria-label'), button.textContent].some((value) =>
      typeof label === 'string' ? value === label : label.test(value ?? ''),
    ),
  );
  expect(target, `missing ${label}`).toBeTruthy();
  await act(async () => {
    target!.click();
    await settle();
  });
};
const select = (text: string) =>
  [...host.querySelectorAll('label')]
    .find(
      (el) =>
        el.firstChild?.textContent === text ||
        el.querySelector('select')?.getAttribute('aria-label') === text ||
        el
          .querySelector('select')
          ?.getAttribute('aria-label')
          ?.endsWith(`の${text}`),
    )
    ?.querySelector('select') as HTMLSelectElement;

beforeEach(() => {
  vi.setSystemTime(new Date('2026-11-30T15:30:00Z'));
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  vi.stubGlobal('CSS', {
    escape: (value: string) => value.replace(/[^A-Za-z0-9_-]/g, '\\$&'),
  });
  if (!hasShowModal)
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
  host = document.createElement('main');
  document.body.appendChild(host);
  root = createRoot(host);
  localStorage.clear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  if (!hasShowModal) {
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  history.replaceState(null, '', '/');
});

it('shows the schedule, month changes, controls, filtered empty state and retries', async () => {
  const entries = [
    { ...evt, present: 0, absent: 0, unanswered: 2 },
    {
      ...evt,
      id: 'b',
      title: '二件目',
      dutySurname: '架空',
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
  expect(host.querySelector('a[href^="/events/e?"]')?.textContent).toContain(
    '当番：-',
  );
  expect(host.querySelector('a[href^="/events/b?"]')?.textContent).toContain(
    '当番：架空',
  );
  await click('カレンダー');
  expect(host.querySelector('a[aria-label="6日 2件"]')).toBeTruthy();
  await pick(select('予定種別'), 'practice');
  expect(host.querySelector('a[aria-label="6日 1件"]')).toBeTruthy();
  await click('一覧');
  expect(host.textContent).not.toContain('二件目');
  await click('翌月');
  expect(host.textContent).toContain('この月の予定はありません');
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
it.each([
  ['tournament', '大会'],
  ['event', 'イベント'],
  ['meeting', '保護者会'],
])(
  'filters the schedule by %s from the URL and the dropdown',
  async (kind, label) => {
    const counts = { present: 0, absent: 0, unanswered: 2 };
    const entries = [
      { ...evt, ...counts, eventType: kind },
      { ...evt, ...counts, id: 'other', title: '別の予定', eventType: 'other' },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ok({ month: '2026-12', events: entries })),
    );
    await mount(`/?month=2026-12&type=${kind}`);
    const filter = select('予定種別');
    expect([...filter.options].map((option) => option.textContent)).toEqual([
      'すべて',
      '通常練習',
      '練習試合',
      '公式試合',
      '大会',
      'イベント',
      '保護者会',
      'その他',
    ]);
    expect(filter.value).toBe(kind);
    expect(host.querySelector('a[href^="/events/e?"]')?.textContent).toContain(
      label,
    );
    expect(host.querySelector('a[href^="/events/other?"]')).toBeNull();
    await pick(filter, 'other');
    expect(host.textContent).toContain('別の予定');
    expect(host.querySelector('a[href^="/events/e?"]')).toBeNull();
  },
);

it('opens all offered quantities and prevents increasing a stopped order while saving', async () => {
  const event = { ...evt, id: 'lunch-quantity' };
  let participant: Participant = {
    ...row,
    lunchType: 2,
    lunchQuantity: 2,
    lunchOrders: [
      { menuNumber: 2, quantity: 2 },
      { menuNumber: 7, quantity: 1 },
    ],
  };
  const writes: AnswerPatch[] = [];
  let finish!: () => void;
  const firstWrite = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      const patch = JSON.parse(String(init.body)) as AnswerPatch;
      writes.push(patch);
      if (writes.length === 1) await firstWrite;
      participant = {
        ...participant,
        ...patch,
        version: participant.version + 1,
      };
      return ok({ ...participant, eventId: event.id });
    }
    if (path.endsWith('/participants'))
      return ok({
        eventId: event.id,
        eventDate: event.eventDate,
        title: event.title,
        participants: [participant],
      });
    if (path.endsWith('/summary')) return ok(summary);
    if (path.endsWith('/lunch-menus'))
      return ok({
        menus: [3, 1, 2, 4, 5].map((menuNumber) => ({
          menuNumber,
          name: menuNumber === 3 ? '架空メニュー' : null,
          priceYen: null,
          description: null,
          enabled: menuNumber !== 2 && menuNumber !== 4,
          imageUrl: null,
          orderedQuantity: 0,
        })),
        refreshAllowed: false,
        editAllowed: true,
      });
    return ok(event);
  });
  vi.stubGlobal('fetch', fetcher);
  try {
    await mount('/events/lunch-quantity');
    await click(/^架空 太郎のお弁当を編集/);
    const dialog = host.querySelector('dialog[open]');
    expect(dialog?.textContent).toContain('お弁当の注文');
    expect(dialog?.textContent).toContain('架空 太郎');
    expect(dialog?.textContent).toContain('架空メニュー');
    expect(
      [...dialog!.querySelectorAll('select')].map((input) => input.value),
    ).toEqual(['0', '2', '0', '0', '1']);
    expect(select('弁当の種類を追加')).toBeUndefined();
    expect(select('4番の個数')).toBeUndefined();
    expect([...select('1番の個数').options].at(-1)?.value).toBe('7');
    expect([...select('7番の個数').options].at(-1)?.value).toBe('1');
    expect(writes).toEqual([]);
    await pick(select('2番の個数'), '2');
    expect(writes).toEqual([]);
    await pick(select('2番の個数'), '1');
    expect([...select('2番の個数').options].at(-1)?.value).toBe('1');
    expect([...select('1番の個数').options].at(-1)?.value).toBe('8');
    await act(async () => select('2番の個数').focus());
    await pick(select('2番の個数'), '0');
    expect(select('2番の個数')).toBeUndefined();
    expect(document.activeElement?.textContent).toBe('閉じる');
    expect(writes).toHaveLength(1);
    expect(dialog?.textContent).toContain('保存中');
    await click('閉じる');
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(host.textContent).toContain('保存中');
  } finally {
    await act(async () => {
      finish();
      await settle();
    });
  }
  expect(writes[1]).toEqual({
    lunchOrders: [{ menuNumber: 7, quantity: 1 }],
    version: 2,
  });
});

it('uses the last confirmed summary for stopped menus and keeps the filter during refresh', async () => {
  const event = { ...evt, id: 'active-lunch-slots' };
  let writes = 0;
  let participant: Participant = {
    ...row,
    lunchType: 2,
    lunchQuantity: 1,
    lunchOrders: [{ menuNumber: 2, quantity: 1 }],
  };
  const another: Participant = {
    ...row,
    memberId: 'other',
    name: '架空 花子',
    lunchType: 5,
    lunchQuantity: 1,
    lunchOrders: [{ menuNumber: 5, quantity: 1 }],
  };
  let finish!: (response: Response) => void;
  const freshSummary = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      writes++;
      const patch = JSON.parse(String(init.body)) as AnswerPatch;
      expect(patch.lunchOrders).toEqual([]);
      participant = {
        ...participant,
        ...patch,
        lunchType: 0,
        lunchQuantity: 0,
        version: participant.version + 1,
      };
      return ok({ ...participant, eventId: event.id });
    }
    if (path.endsWith('/participants'))
      return ok({
        eventId: event.id,
        eventDate: event.eventDate,
        title: event.title,
        participants: [participant, another],
      });
    if (path.endsWith('/summary'))
      return writes
        ? freshSummary
        : ok({ ...summary, lunch: { total: 1, byType: [0, 1, 0, 0, 0] } });
    if (path.endsWith('/lunch-menus'))
      return ok({
        menus: defaultLunchMenuNumbers.map((menuNumber) => ({
          menuNumber,
          name: null,
          priceYen: null,
          description: null,
          enabled: menuNumber === 1 || menuNumber === 3,
          imageUrl: null,
          orderedQuantity: menuNumber === 5 ? 9 : 0,
        })),
        refreshAllowed: false,
        editAllowed: true,
      });
    return ok(event);
  });
  const menuText = () =>
    host.querySelector('[aria-labelledby="lunch-title"]')?.textContent;
  const summaryText = () => host.querySelector('#summary')?.textContent;
  const filter = () => select('弁当で絞り込み');
  const filterOptions = () =>
    [...filter().options].map((option) => option.value);
  vi.stubGlobal('fetch', fetcher);
  try {
    await mount('/events/active-lunch-slots');
    expect(filterOptions()).toEqual(['all', 'ordered', '0', '1', '2', '3']);
    expect(menuText()).toContain('#5');
    expect(menuText()).toContain('受付停止');
    expect(menuText()).not.toContain('#4');
    expect(summaryText()).toContain('2番: 1 個');
    expect(summaryText()).not.toContain('4番');
    expect(summaryText()).not.toContain('5番');

    await pick(filter(), '2');
    await click(/^架空 太郎のお弁当を編集/);
    await pick(select('2番の個数'), '0');
    expect(writes).toBe(1);
    expect(host.textContent).toContain('集計を更新中');
    expect(filterOptions()).toEqual(['all', 'ordered', '0', '1', '2', '3']);
    expect(filter().value).toBe('2');
    expect(menuText()).toContain('#5');
    expect(summaryText()).toContain('2番: 1 個');
    await click('閉じる');
    expect(filter().value).toBe('2');
    expect(
      fetcher.mock.calls.filter(([url]) => url.endsWith('/lunch-menus')),
    ).toHaveLength(1);
  } finally {
    await act(async () => {
      finish(ok({ ...summary, lunch: { total: 1, byType: [0, 0, 0, 1, 0] } }));
      await settle();
    });
  }
  expect(summaryText()).toContain('4番: 1 個');
  expect(menuText()).toContain('#5');
  expect(menuText()).not.toContain('#2');
  expect(summaryText()).not.toContain('2番');
  expect(summaryText()).not.toContain('5番');
  expect(filterOptions()).toEqual(['all', 'ordered', '0', '1', '3', '4']);
  expect(filter().value).toBe('all');
  expect(host.querySelectorAll('[data-answer-row]')).toHaveLength(2);
});

it.each([false, true])(
  'preserves filtered recovery and restores focus with a closed editor: %s',
  async (collapsed) => {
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
          : ok({ ...row, eventId: 'e', version: 2, lunchQuantity: 2 });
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
    await click(/^架空 太郎のお弁当を編集/);
    await pick(select('1番の個数'), '2');
    expect(host.textContent).toContain('先に保存');
    await pick(select('出欠で絞り込み'), 'absent');
    expect(select('1番の個数')).toBeTruthy();
    if (collapsed) await click('閉じる');
    await click('最新値を再取得');
    expect(host.textContent).toContain('最新値を取得しました');
    await click('確認を閉じる');
    if (!collapsed) {
      expect(document.activeElement).toBe(select('1番の個数'));
      await click('閉じる');
    }
    expect(host.textContent).toContain('絞り込み結果はありません');
    expect(document.activeElement).toBe(host.querySelector('#answers-title'));
    await click('絞り込みをリセット');
    fail = false;
    await click(/^架空 太郎のお弁当を編集/);
    await pick(select('1番の個数'), '2');
    expect(host.textContent).toContain('保存済み');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await act(async () => window.dispatchEvent(new Event('offline')));
    expect(select('1番の個数').disabled).toBe(true);
    expect(host.textContent).toContain('オフライン');
  },
);
it('keeps an edited answer in a filtered list while saving and updates the full summary', async () => {
  let saved = {
    ...row,
    attendance: 'unanswered' as Participant['attendance'],
    carpool: 'unanswered' as Participant['carpool'],
    lunchType: 0 as Participant['lunchType'],
    lunchQuantity: 0 as Participant['lunchQuantity'],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        const patch = JSON.parse(String(init.body));
        saved = { ...saved, ...patch, version: saved.version + 1 };
        return ok({ ...saved, eventId: 'e' });
      }
      if (url.endsWith('/participants'))
        return ok({
          eventId: 'e',
          eventDate: evt.eventDate,
          title: evt.title,
          participants: [saved],
        });
      if (url.endsWith('/summary'))
        return ok({
          ...summary,
          total: 1,
          present: Number(saved.attendance === 'present'),
          unanswered: Number(saved.attendance === 'unanswered'),
        });
      return ok(evt);
    }),
  );
  await mount('/events/e?view=summary');
  const answers = [...host.querySelectorAll('h2')].find(
    (heading) => heading.textContent === '回答一覧',
  )!;
  const summarySection = host.querySelector('#summary')!;
  expect(
    answers.compareDocumentPosition(summarySection) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(select('出欠')).toBeTruthy();
  expect(select('乗合').disabled).toBe(true);
  await pick(select('出欠で絞り込み'), 'unanswered');
  await act(async () => select('出欠').focus());
  await pick(select('出欠'), 'present');
  expect(host.textContent).toContain('保存済み');
  expect(document.activeElement).toBe(select('出欠'));
  expect(host.querySelector('[aria-label="出欠の入力"]')).toBeNull();
  await act(async () => select('乗合').focus());
  await pick(select('乗合'), 'round_trip');
  expect(document.activeElement).toBe(select('乗合'));
  expect(host.querySelector('[aria-label="乗合の入力"]')).toBeNull();
  const filter = select('出欠で絞り込み');
  await act(async () => filter.focus());
  expect(document.activeElement).toBe(filter);
  expect(host.textContent).toContain('絞り込み結果はありません');
  await click('絞り込みをリセット');
  await click(/^架空 太郎のお弁当を編集/);
  await pick(select('2番の個数'), '1');
  expect(select('2番の個数').value).toBe('1');
  await pick(filter, 'unanswered');
  await click('閉じる');
  expect(host.textContent).toContain('絞り込み結果はありません');
  expect(document.activeElement).toBe(answers);
  expect(summarySection.textContent).toContain('未回答 0人');
});

it('retries summary counts and the exception names and remarks together without resetting the answer editor', async () => {
  let current: Participant = {
    ...row,
    attendance: 'late',
    remarks: '先の備考',
  };
  let refresh = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        current = {
          ...current,
          attendance: 'early',
          remarks: '他の担当者の備考',
          version: 3,
        };
        refresh = true;
        return ok({ ...row, eventId: 'e', attendance: 'present', version: 2 });
      }
      if (url.endsWith('/participants'))
        return ok({
          eventId: 'e',
          eventDate: evt.eventDate,
          title: evt.title,
          participants: [current],
        });
      if (url.endsWith('/summary'))
        return ok({
          ...summary,
          total: 1,
          present: 0,
          late: refresh ? 0 : 1,
          early: refresh ? 1 : 0,
        });
      return ok(evt);
    }),
  );
  await mount('/events/e');
  const summarySection = host.querySelector('#summary')!;
  expect(summarySection.textContent).toContain('先の備考');
  await pick(select('出欠'), 'present');
  expect(summarySection.textContent).toContain('他の担当者の備考');
  expect(summarySection.textContent).not.toContain('先の備考');
  expect(select('出欠').value).toBe('present');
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
  await click('表示テーマ（端末に合わせる）');
  const dark = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ].find((item) => item.textContent === 'ダーク');
  expect(dark).toBeTruthy();
  await act(async () => dark?.click());
  expect(
    host.querySelector('button[aria-label="表示テーマ（ダーク）"]'),
  ).toBeTruthy();
  spies.mockRestore();
  await mount('/answers');
  expect(host.textContent).toContain('予定を選んでください');
});

it('MVP-RECOVERY keeps a row blocked until both readbacks succeed and can close a removed row', async () => {
  let summaryFails = false;
  let memberGone = false;
  let patches = 0;
  const requests = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      patches++;
      return new Response('offline', { status: 503 });
    }
    if (url.endsWith('/participants'))
      return ok({
        eventId: 'e',
        eventDate: evt.eventDate,
        title: evt.title,
        participants: memberGone ? [] : [row],
      });
    if (url.endsWith('/summary'))
      return summaryFails
        ? new Response('offline', { status: 503 })
        : ok(summary);
    return ok(evt);
  });
  vi.stubGlobal('fetch', requests);
  await mount('/events/e');
  await click(/^架空 太郎のお弁当を編集/);
  await pick(select('1番の個数'), '2');
  expect(host.textContent).toContain('保存結果を確認できません');
  summaryFails = true;
  await click('最新値を再取得');
  expect(host.textContent).toContain('集計の最新値を取得できませんでした');
  expect(select('1番の個数').disabled).toBe(true);
  expect(host.textContent).not.toContain(
    '最新値を取得しました。内容を確認してください',
  );
  summaryFails = false;
  await click('最新値を再取得');
  expect(host.textContent).toContain(
    '最新値を取得しました。内容を確認してください',
  );
  await click('確認を閉じる');
  await pick(select('1番の個数'), '2');
  memberGone = true;
  await click('最新値を再取得');
  expect(host.textContent).toContain('回答対象が見つかりません');
  await click('対象外の回答を閉じる');
  expect(host.textContent).toContain('対象者はいません');
  expect(patches).toBe(2);
});

it.each([
  { olderStatus: 200, latestStatus: 200 },
  { olderStatus: 404, latestStatus: 200 },
  { olderStatus: 200, latestStatus: 503 },
  { olderStatus: 404, latestStatus: 200, latestFirst: true },
])(
  'recovers an answer using the latest overlapping summary result ($olderStatus, $latestStatus, latest first $latestFirst)',
  async ({ olderStatus, latestStatus, latestFirst }) => {
    const other = { ...row, memberId: 'other', name: '架空 次郎' };
    const current = { ...row, attendance: 'late', version: 2 };
    const newest = {
      ...current,
      attendance: 'early',
      version: 3,
      remarks: '最新の備考',
    };
    let recovering = false;
    let finishOlder!: (response: Response) => void;
    let finishLatest!: (response: Response) => void;
    const older = new Promise<Response>((resolve) => {
      finishOlder = resolve;
    });
    const latest = new Promise<Response>((resolve) => {
      finishLatest = resolve;
    });
    let summaryReads = 0;
    const error = (status: number, code: string) =>
      new Response(
        JSON.stringify({
          success: false,
          data: null,
          error: {
            code,
            message: 'fixture error',
            details: null,
          },
        }),
        { status },
      );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === 'PATCH') {
          return url.endsWith('/other')
            ? ok({ ...other, eventId: 'e', attendance: 'late', version: 2 })
            : error(409, 'VERSION_CONFLICT');
        }
        if (url.endsWith('/participants')) {
          return ok({
            eventId: 'e',
            eventDate: evt.eventDate,
            title: evt.title,
            participants: [
              summaryReads >= 3 ? newest : recovering ? current : row,
              other,
            ],
          });
        }
        if (url.endsWith('/summary')) {
          summaryReads++;
          if (summaryReads === 1) return ok(summary);
          return summaryReads === 2 ? older : latest;
        }
        return ok(evt);
      }),
    );
    const attendance = (name: string) => {
      const input = host.querySelector(`select[aria-label="${name}の出欠"]`);
      if (!(input instanceof HTMLSelectElement))
        throw new Error(`Missing attendance selector for ${name}`);
      return input;
    };
    await mount('/events/e');
    await pick(attendance(row.name), 'early');
    recovering = true;
    await click('最新値を再取得');
    expect(summaryReads).toBe(2);
    await pick(attendance(other.name), 'late');
    expect(summaryReads).toBe(3);

    const settleOlder = () =>
      act(async () => {
        finishOlder(
          olderStatus === 404 ? error(404, 'NOT_FOUND') : ok(summary),
        );
        await settle();
      });
    if (!latestFirst) {
      await settleOlder();
      expect(host.textContent).not.toContain('回答対象が見つかりません');
      expect(host.textContent).not.toContain('最新値を取得できませんでした');
      expect(host.textContent).not.toContain('最新値を取得しました');
      expect(attendance(row.name).disabled).toBe(true);
    }

    await act(async () => {
      finishLatest(
        latestStatus === 503
          ? new Response('offline', { status: 503 })
          : ok({ ...summary, present: 0, early: 1, late: 1, unanswered: 0 }),
      );
      await settle();
    });
    if (latestStatus === 503) {
      expect(
        host.querySelector('[data-answer-row="m"]')?.textContent,
      ).toContain('最新値を取得できませんでした');
      expect(attendance(row.name).disabled).toBe(true);
    } else {
      expect(host.textContent).toContain('最新値を取得しました');
      expect(attendance(row.name).value).toBe('early');
      expect(host.querySelector('#summary')?.textContent).toContain('早退 1人');
      expect(host.querySelector('#summary')?.textContent).toContain(
        '最新の備考',
      );
    }
    if (latestFirst) {
      await settleOlder();
      expect(host.textContent).not.toContain('回答対象が見つかりません');
      expect(host.textContent).not.toContain('最新値を取得できませんでした');
      expect(attendance(row.name).value).toBe('early');
      expect(host.querySelector('#summary')?.textContent).toContain('早退 1人');
      expect(host.querySelector('#summary')?.textContent).toContain(
        '最新の備考',
      );
    }
  },
);

it('restores focus to the recovered inline ride control instead of attendance', async () => {
  let current = row;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        expect(JSON.parse(String(init.body))).toMatchObject({
          carpool: 'not_required',
        });
        current = { ...current, carpool: 'unanswered', version: 2 };
        return new Response(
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
        );
      }
      if (url.endsWith('/participants'))
        return ok({
          eventId: 'e',
          eventDate: evt.eventDate,
          title: evt.title,
          participants: [current],
        });
      if (url.endsWith('/summary')) return ok(summary);
      return ok(evt);
    }),
  );
  await mount('/events/e');
  const ride = select('乗合');
  expect(
    [...ride.options]
      .filter((option) => !option.disabled)
      .map((option) => option.textContent),
  ).toEqual(['行き', '帰り', '往復', '-']);
  expect(ride.querySelector('option[value="required"]')).toBeNull();
  expect(ride.selectedOptions[0]?.textContent).toBe('未指定');
  expect(host.textContent).toContain('現在の回答：必要（区分未指定）');
  expect(
    select('乗合で絞り込み').querySelector('option[value="required"]'),
  ).toBeNull();
  await act(async () => select('乗合').focus());
  await pick(select('乗合'), 'not_required');
  expect(select('乗合').disabled).toBe(true);
  await click('最新値を再取得');
  expect(select('乗合').value).toBe('not_required');
  const confirmation = [...host.querySelectorAll('button')].find(
    (button) => button.textContent === '確認を閉じる',
  )!;
  await act(async () => confirmation.focus());
  await click('確認を閉じる');
  expect(select('乗合').disabled).toBe(false);
  expect(document.activeElement).toBe(select('乗合'));
});

async function fillRemarks(textarea: HTMLTextAreaElement, value: string) {
  await act(async () => {
    const setValue = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )?.set;
    setValue!.call(textarea, value);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('flushes a remarks draft on blur before changing attendance in a filtered row', async () => {
  let current: Participant = {
    ...row,
    attendance: 'unanswered',
    carpool: 'unanswered',
    lunchType: 0,
    lunchQuantity: 0,
    remarks: '保存済み',
  };
  const writes: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        const patch = JSON.parse(String(init.body));
        writes.push(patch);
        current = { ...current, ...patch, version: current.version + 1 };
        return ok({ ...current, eventId: 'e' });
      }
      if (url.endsWith('/participants'))
        return ok({
          eventId: 'e',
          eventDate: evt.eventDate,
          title: evt.title,
          participants: [current],
        });
      if (url.endsWith('/summary')) return ok(summary);
      return ok(evt);
    }),
  );
  await mount('/events/e');
  const filter = select('出欠で絞り込み');
  await pick(filter, 'unanswered');
  const textarea = host.querySelector('textarea');
  expect(textarea).not.toBeNull();
  expect(textarea?.value).toBe('保存済み');
  await act(async () => textarea?.focus());
  await fillRemarks(textarea!, '編集した備考\n二行目');
  expect(writes).toEqual([]);
  await act(async () => select('出欠').focus());
  expect(writes[0]).toEqual({ remarks: '編集した備考\n二行目', version: 1 });
  await pick(select('出欠'), 'present');
  await act(async () => filter.focus());
  expect(writes[1]).toEqual({ attendance: 'present', version: 2 });
  expect(host.querySelector('textarea')).toBeNull();
  expect(document.activeElement).toBe(filter);
});

it('keeps unsent remarks through readback after an unrelated answer conflict', async () => {
  let current: Participant = { ...row, remarks: '元の備考' };
  const writes: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        const patch = JSON.parse(String(init.body));
        writes.push(patch);
        if (patch.carpool) {
          current = {
            ...current,
            attendance: 'absent',
            carpool: 'unanswered',
            lunchType: 0,
            lunchQuantity: 0,
            remarks: '他の担当者の備考',
            version: 2,
          };
          return new Response(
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
          );
        }
        current = { ...current, ...patch, version: current.version + 1 };
        return ok({ ...current, eventId: 'e' });
      }
      if (url.endsWith('/participants'))
        return ok({
          eventId: 'e',
          eventDate: evt.eventDate,
          title: evt.title,
          participants: [current],
        });
      if (url.endsWith('/summary')) return ok(summary);
      return ok(evt);
    }),
  );
  await mount('/events/e');
  const filter = select('出欠で絞り込み');
  await pick(filter, 'present');
  await fillRemarks(host.querySelector('textarea')!, '送信前の下書き');
  await pick(select('乗合'), 'not_required');
  await click('最新値を再取得');
  await click('確認を閉じる');
  expect(select('出欠').value).toBe('absent');
  expect(host.querySelector('textarea')?.value).toBe('送信前の下書き');
  expect(writes).toEqual([{ carpool: 'not_required', version: 1 }]);
  await act(async () => {
    host.querySelector('textarea')?.focus();
    filter.focus();
    await settle();
  });
  expect(writes[1]).toEqual({ remarks: '送信前の下書き', version: 2 });
});

it('uses read-back remarks after a conflict before allowing another save', async () => {
  let current: Participant = { ...row, remarks: '元の備考' };
  let patches = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        patches++;
        current = {
          ...current,
          remarks: '他の担当者が保存した備考',
          version: 2,
        };
        return new Response(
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
        );
      }
      if (url.endsWith('/participants'))
        return ok({
          eventId: 'e',
          eventDate: evt.eventDate,
          title: evt.title,
          participants: [current],
        });
      if (url.endsWith('/summary')) return ok(summary);
      return ok(evt);
    }),
  );
  await mount('/events/e');
  const textarea = () => host.querySelector('textarea')!;
  await act(async () => textarea().focus());
  await fillRemarks(textarea(), '競合した入力');
  await act(async () => {
    select('出欠').focus();
    await settle();
  });
  expect(textarea().value).toBe('競合した入力');
  await click('最新値を再取得');
  await click('確認を閉じる');
  expect(textarea().value).toBe('他の担当者が保存した備考');
  await act(async () => {
    textarea().focus();
    select('出欠').focus();
    await settle();
  });
  expect(patches).toBe(1);
});

it('retains a newer unsent remarks draft when an earlier automatic save conflicts', async () => {
  let current: Participant = { ...row, remarks: '元の備考' };
  const writes: AnswerPatch[] = [];
  let releaseConflict!: (response: Response) => void;
  const firstSave = new Promise<Response>((resolve) => {
    releaseConflict = resolve;
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        const patch = JSON.parse(String(init.body)) as AnswerPatch;
        writes.push(patch);
        if (writes.length === 1) return firstSave;
        current = { ...current, ...patch, version: current.version + 1 };
        return ok({ ...current, eventId: 'e' });
      }
      if (url.endsWith('/participants'))
        return ok({
          eventId: 'e',
          eventDate: evt.eventDate,
          title: evt.title,
          participants: [current],
        });
      if (url.endsWith('/summary')) return ok(summary);
      return ok(evt);
    }),
  );
  await mount('/events/e');
  const input = () => host.querySelector('textarea')!;
  const enter = async (value: string) => {
    await act(async () => input().focus());
    await fillRemarks(input(), value);
    await act(async () => select('出欠').focus());
  };
  await enter('先に送った備考');
  await enter('送信前の新しい備考');
  expect(writes).toEqual([{ remarks: '先に送った備考', version: 1 }]);

  await act(async () => {
    current = { ...current, remarks: '他の担当者の備考', version: 2 };
    releaseConflict(
      new Response(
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
      ),
    );
    await settle();
  });
  await click('最新値を再取得');
  await click('確認を閉じる');
  expect(input().value).toBe('送信前の新しい備考');
  expect(writes).toHaveLength(1);
  await act(async () => {
    input().focus();
    select('出欠').focus();
    await settle();
  });
  expect(writes[1]).toEqual({ remarks: '送信前の新しい備考', version: 2 });
});

it('keeps an unknown lunch menu neutral and still displays a saved order', async () => {
  let finish!: (response: Response) => void;
  const waiting = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const event = { ...evt, id: 'waiting-lunch' };
  const noOrder = { ...row, memberId: 'other', lunchType: 0, lunchQuantity: 0 };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.endsWith('/participants'))
        return ok({
          eventId: event.id,
          eventDate: event.eventDate,
          title: event.title,
          participants: [row, noOrder],
        });
      if (url.endsWith('/lunch-menus')) return waiting;
      if (url.endsWith('/summary')) return ok(summary);
      return ok(event);
    }),
  );
  try {
    await mount('/events/waiting-lunch');
    for (const [memberId, value] of [
      ['m', 'あり'],
      ['other', '-'],
    ]) {
      const answer = host.querySelector(`[data-answer-row="${memberId}"]`)!;
      const lunchStatus = Array.from(answer.querySelectorAll('p')).find(
        (element) => element.textContent === value,
      );
      expect(lunchStatus?.classList.contains('bg-muted!')).toBe(true);
      expect(answer.querySelector('button[aria-haspopup="dialog"]')).toBeNull();
    }
  } finally {
    await act(async () => {
      finish(ok({ menus: [], refreshAllowed: false, editAllowed: true }));
      await settle();
    });
  }
});

it('MVP-OVERVIEW shows event kind and hides unspecified ending times', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url.endsWith('/participants')
        ? ok({
            eventId: 'e',
            eventDate: evt.eventDate,
            title: evt.title,
            participants: [row],
          })
        : url.endsWith('/summary')
          ? ok(summary)
          : ok({
              ...evt,
              eventType: 'official_game',
              meetingTime: '08:30',
              startTime: '09:00',
              endTime: null,
            }),
    ),
  );
  await mount('/events/e');
  expect(host.textContent).toContain('種別：公式試合');
  expect(host.textContent).toContain('集合：08:30');
  expect(host.textContent).toContain('開始：09:00');
  expect(host.textContent).not.toContain('終了：');
});

it.each([
  {
    mapUrl: 'https://example.com/field',
    opponent: '架空クラブ',
    description: '集合は正門\n持ち物は水筒',
  },
  { mapUrl: 'javascript:void(0)', opponent: null, description: null },
  { mapUrl: null, opponent: null, description: null },
])(
  'only shows provided event details and a safe map link ($mapUrl)',
  async (fields) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/participants'))
          return ok({
            eventId: 'e',
            eventDate: evt.eventDate,
            title: evt.title,
            participants: [row],
          });
        if (url.endsWith('/summary')) return ok(summary);
        return ok({ ...evt, ...fields, eventType: 'tournament' });
      }),
    );
    await mount('/events/e');
    const link = [...host.querySelectorAll('a')].find(
      (a) => a.textContent === '地図を開く',
    );
    expect(host.textContent).toContain('種別：大会');
    if (fields.opponent && fields.description) {
      expect(host.textContent).toContain('対戦相手：架空クラブ');
      expect(host.textContent).toContain(fields.description);
      expect(link?.href).toBe(fields.mapUrl);
      expect(link?.target).toBe('_blank');
      expect(link?.rel.split(' ').sort()).toEqual(['noopener', 'noreferrer']);
    } else {
      expect(host.textContent).not.toContain('対戦相手');
      expect(link).toBeUndefined();
      expect(host.querySelector('a[href^="javascript:"]')).toBeNull();
    }
  },
);

it('MVP-SUMMARY preserves successful save while summary loads, fails and manually retries', async () => {
  let summaryReads = 0;
  let finish!: (response: Response) => void;
  const delayed = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH')
        return ok({ ...row, eventId: 'e', lunchQuantity: 2, version: 2 });
      if (url.endsWith('/participants'))
        return ok({
          eventId: 'e',
          eventDate: evt.eventDate,
          title: evt.title,
          participants: [row],
        });
      if (url.endsWith('/summary')) {
        summaryReads++;
        if (summaryReads === 2) return delayed;
        return ok(
          summaryReads === 1
            ? summary
            : { ...summary, present: 2, unanswered: 0 },
        );
      }
      return ok(evt);
    }),
  );
  await mount('/events/e');
  expect(host.textContent).not.toContain('最新の集計');
  await click(/^架空 太郎のお弁当を編集/);
  await pick(select('1番の個数'), '2');
  expect(host.textContent).toContain('保存済み');
  expect(host.textContent).toContain('集計を更新中…');
  expect(host.textContent).not.toContain('集計の最新値を取得できませんでした');
  await act(async () => {
    finish(new Response('offline', { status: 503 }));
    await settle();
  });
  expect(host.textContent).toContain('保存済み');
  expect(host.textContent).toContain('集計の最新値を取得できませんでした');
  await click('集計を再取得');
  expect(host.querySelector('#summary')?.textContent).toContain('未回答 0人');
  expect(host.textContent).not.toContain('最新の集計');
  expect(host.textContent).toContain('保存済み');
  expect(host.textContent).not.toContain('集計の最新値を取得できませんでした');
});

it.each(['not found', 'malformed success', 'skipped version'])(
  'MVP-SAVE %s can only be resolved by explicit readback',
  async (mode) => {
    let requests = 0,
      removed = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === 'PATCH') {
          requests++;
          return mode === 'malformed success'
            ? ok({ unexpected: true })
            : ok({ ...row, eventId: 'e', lunchQuantity: 2, version: 5 });
        }
        if (url.endsWith('/participants')) {
          if (removed)
            return new Response(
              JSON.stringify({
                success: false,
                data: null,
                error: { code: 'NOT_FOUND', message: 'missing', details: null },
              }),
              { status: 404 },
            );
          return ok({
            eventId: 'e',
            eventDate: evt.eventDate,
            title: evt.title,
            participants: [row],
          });
        }
        if (url.endsWith('/summary')) return ok(summary);
        return ok(evt);
      }),
    );
    await mount('/events/e');
    await click(/^架空 太郎のお弁当を編集/);
    await pick(select('1番の個数'), '2');
    expect(host.textContent).toContain('保存結果を確認できません');
    removed = mode === 'not found';
    await click('最新値を再取得');
    if (removed) {
      expect(host.textContent).toContain('回答対象が見つかりません');
      await click('対象外の回答を閉じる');
      expect(host.textContent).toContain('対象者はいません');
    } else {
      expect(host.textContent).toContain(
        '最新値を取得しました。内容を確認してください',
      );
      expect(select('1番の個数').value).toBe('1');
    }
    expect(requests).toBe(1);
  },
);

it.each([
  '/schedule/2026-13-45',
  '/schedule/2026-02-29',
  '/schedule/2026-04-31',
  '/schedule/2026-2-01',
  '/schedule/not-a-date',
  '/schedule/',
])(
  'F5 invalid route %s has a clear return link and makes no request',
  async (path) => {
    const fetcher = vi.fn(async () => ok({ month: '2026-12', events: [] }));
    vi.stubGlobal('fetch', fetcher);
    await mount(path);
    expect(host.querySelector('h1')?.textContent).toBe(
      '日付が正しくありません',
    );
    expect(
      [...host.querySelectorAll('a[href="/"]')].map((link) => link.textContent),
    ).toContain('ホームに戻る');
    expect(host.textContent).not.toContain('再試行');
    expect(fetcher).not.toHaveBeenCalled();
  },
);

it.each(['/schedule/2028-02-29', '/schedule/2026-12-06'])(
  'F5 valid %s still loads its month',
  async (path) => {
    const month = path.slice(10, 17);
    const fetcher = vi.fn(async () => ok({ month, events: [] }));
    vi.stubGlobal('fetch', fetcher);
    await mount(path);
    expect(fetcher).toHaveBeenCalledWith(
      `/api/events?month=${month}`,
      expect.anything(),
    );
    expect(host.textContent).toContain('この日の予定はありません');
    expect(host.textContent).not.toContain('日付が正しくありません');
  },
);

it('F4 a late old month response cannot replace the selected month', async () => {
  let finishOld!: (response: Response) => void;
  const old = new Promise<Response>((resolve) => {
    finishOld = resolve;
  });
  const fetcher = vi.fn(async (url: string) =>
    url.endsWith('2026-12')
      ? old
      : ok({
          month: '2027-01',
          events: [
            {
              ...evt,
              eventDate: '2027-01-06',
              title: '翌月の予定',
              present: 0,
              absent: 0,
              unanswered: 2,
            },
          ],
        }),
  );
  vi.stubGlobal('fetch', fetcher);
  await mount('/');
  await click('翌月');
  expect(host.textContent).toContain('2027年1月');
  expect(host.textContent).toContain('翌月の予定');
  await act(async () => {
    finishOld(
      ok({
        month: '2026-12',
        events: [
          { ...evt, title: '古い応答', present: 0, absent: 0, unanswered: 2 },
        ],
      }),
    );
    await settle();
  });
  expect(host.textContent).toContain('2027年1月');
  expect(host.textContent).toContain('翌月の予定');
  expect(host.textContent).not.toContain('古い応答');
});

it('resets the answer list to all participants in display order while an answer is saving', async () => {
  const attendees = [
    {
      ...row,
      attendance: 'unanswered',
      carpool: 'unanswered',
      lunchType: 0,
      lunchQuantity: 0,
    },
    { ...row, memberId: 'z', name: '架空 花子', attendance: 'absent' },
    { ...row, memberId: 'a', name: '架空 二郎', attendance: 'present' },
  ];
  let complete!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    complete = resolve;
  });
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') return pending;
    if (path.endsWith('/participants'))
      return ok({
        eventId: 'e',
        eventDate: evt.eventDate,
        title: evt.title,
        participants: attendees,
      });
    if (path.endsWith('/summary')) return ok(summary);
    return ok(evt);
  });
  vi.stubGlobal('fetch', fetcher);
  try {
    await mount('/events/e');
    const filter = select('出欠で絞り込み');
    await pick(filter, 'unanswered');
    expect(host.querySelectorAll('[data-answer-row]')).toHaveLength(1);
    await pick(select('出欠'), 'present');
    expect(host.textContent).toContain('保存中');
    const requestCount = fetcher.mock.calls.length;
    await click('絞り込みをリセット');
    expect(filter.value).toBe('all');
    expect(
      [...host.querySelectorAll('[data-answer-row]')].map((entry) =>
        entry.getAttribute('data-answer-row'),
      ),
    ).toEqual(['m', 'z', 'a']);
    expect(select('架空 太郎の出欠').value).toBe('present');
    expect(host.textContent).toContain('保存中');
    expect(fetcher).toHaveBeenCalledTimes(requestCount);
  } finally {
    await act(async () => {
      complete(ok({ ...row, eventId: 'e', attendance: 'present', version: 2 }));
      await settle();
    });
  }
});
