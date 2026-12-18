// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { Login } from '../../src/client/pages/Login';
import { AdminSettings } from '../../src/client/pages/AdminSettings';
import { TeamMemberships } from '../../src/client/pages/Teams';
import { AuditLogs } from '../../src/client/pages/AuditLogs';
import {
  ManageEvent,
  ScheduleRegistration,
} from '../../src/client/pages/ManageEvent';
import { ManageMembers } from '../../src/client/pages/ManageMembers';
import { App } from '../../src/client/App';
import { api } from '../../src/client/api/client';
import { setActiveTeam } from '../../src/client/hooks/device-settings';

let root: Root, host: HTMLElement;
let dialogWasPolyfilled: boolean;
const ok = (data: unknown) =>
  new Response(JSON.stringify({ success: true, data, error: null }));
const denied = (
  status = 400,
  code = 'INVALID_REQUEST',
  details: unknown = null,
) =>
  new Response(
    JSON.stringify({
      success: false,
      data: null,
      error: { code, message: '拒否しました', details },
    }),
    { status },
  );
const failure = () => new Response('failed', { status: 500 });
const render = (element: ReactNode) =>
  act(async () => {
    root.render(element);
  });
const body = () => host.textContent;
const textFields = () =>
  Array.from(
    host.querySelectorAll(
      'input:not([type=checkbox]):not([type=radio]),textarea',
    ),
  ) as (HTMLInputElement | HTMLTextAreaElement)[];
const fill = async (index: number, value: string) =>
  act(async () => {
    const input = textFields()[index];
    if (!input) throw new Error(`field ${index} missing`);
    const target =
      input instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement
        : HTMLInputElement;
    Object.getOwnPropertyDescriptor(target.prototype, 'value')!.set!.call(
      input,
      value,
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const findButton = (label: string) =>
  [...host.querySelectorAll('button')].find(
    (e) =>
      e.textContent?.trim() === label || e.getAttribute('aria-label') === label,
  );
const click = async (label: string) =>
  act(async () => {
    const button = findButton(label);
    if (!button) throw new Error(`button absent ${label}: ${body()}`);
    button.click();
  });
const submit = async () =>
  act(async () => {
    host
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
const check = async (index: number) =>
  act(async () => {
    host
      .querySelectorAll<HTMLInputElement>('input[type=checkbox]')
      [index].click();
  });
const pick = async (index: number, value: string) =>
  act(async () => {
    const select = host.querySelectorAll('select')[index];
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
const session = { teamId: 'fixture-team', role: 'admin' };
const fixture = {
  id: 'm1',
  lastName: '架空',
  firstName: '選手',
  grade: 2,
  status: 'active',
};
const event = {
  title: '架空予定',
  eventType: 'practice',
  eventDate: '2026-12-20',
  carpoolEnabled: true,
  lunchEnabled: true,
  status: 'scheduled',
  targetType: 'members',
  targetFilter: ['m1'],
};
const menuList = {
  editAllowed: true,
  refreshAllowed: false,
  menus: [1, 2, 3, 4, 5].map((menuNumber) => ({
    menuNumber,
    name: null,
    description: null,
    priceYen: null,
    imageUrl: null,
    orderedQuantity: 0,
    enabled: true,
  })),
};
const mock = (
  handler: (path: string, init?: RequestInit) => Response | Promise<Response>,
) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => handler(path, init)),
  );

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal('CSS', {
    escape: (value: string) =>
      value.replace(/[^A-Za-z0-9_-]/g, (symbol) => `\\${symbol}`),
  });
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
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
  localStorage.clear();
  sessionStorage.clear();
  setActiveTeam();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  if (dialogWasPolyfilled) {
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('session shell never renders admin views for a general login and fail closes for unavailable session', async () => {
  history.replaceState(null, '', '/admin/settings');
  mock(() => ok({ ...session, role: 'general' }));
  await render(<App key="general" />);
  expect(body()).toContain('管理権限が必要です');
  mock(failure);
  await render(<App key="unavailable" />);
  expect(body()).toContain('ログイン状態を確認できません');
  mock(() => denied(401, 'UNAUTHORIZED'));
  await render(<App key="unauthorized" />);
  expect(body()).toContain('ログイン');
});

it('shows authentication failure, unknown outcome, then success and clears input', async () => {
  const onLogin = vi.fn();
  mock(() => denied(401, 'INVALID_CREDENTIALS'));
  await render(<Login onLogin={onLogin} />);
  await fill(0, 'fixture');
  await fill(1, 'wrong passphrase');
  await submit();
  expect(body()).toContain('拒否しました');
  expect(textFields()[1].value).toBe('');
  mock(failure);
  await submit();
  expect(body()).toContain('ログインの結果を確認できません');
  mock(() => ok(session));
  await fill(1, 'fixture passphrase');
  await submit();
  expect(onLogin).toHaveBeenCalledWith(session);
});

it('creates or joins through one account form and blocks competing submissions', async () => {
  let complete!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    complete = resolve;
  });
  mock(() => pending);
  const requests = vi.mocked(fetch);
  const onLogin = vi.fn();
  await render(<Login onLogin={onLogin} />);
  await click('アカウント作成');
  await fill(0, 'fixture-account');
  await fill(1, 'synthetic password');
  await fill(2, '架空チーム');
  await submit();
  await submit();
  expect(requests.mock.calls).toHaveLength(1);
  expect(requests.mock.calls[0][0]).toBe('/api/auth/personal/signup');
  expect(JSON.parse(String(requests.mock.calls[0][1]?.body))).toEqual({
    loginName: 'fixture-account',
    password: 'synthetic password',
    teamName: '架空チーム',
  });
  await act(async () => complete(ok({ ...session, personal: true })));
  expect(onLogin).toHaveBeenCalledWith({ ...session, personal: true });

  const joined = { ...session, personal: true, role: 'general' };
  requests.mockImplementation(async () => ok(joined));
  await pick(0, 'join');
  expect(body()).toContain('招待コード');
  await fill(1, 'synthetic password');
  await fill(2, 'a'.repeat(64));
  await submit();
  expect(JSON.parse(String(requests.mock.calls[1][1]?.body))).toEqual({
    loginName: 'fixture-account',
    password: 'synthetic password',
    inviteCode: 'a'.repeat(64),
  });
  expect(onLogin).toHaveBeenLastCalledWith(joined);
  expect(textFields()[1].value).toBe('');
  await click('ログインに戻る');
  expect(host.querySelector('h1')?.textContent).toBe('ログイン');
});

it('writes team privacy preference, renders audit names and reports password failure and success', async () => {
  let password = 'denied';
  const calls = vi.fn();
  mock((path, init) => {
    calls(path, init);
    if (path.endsWith('/audit-logs'))
      return ok({
        entries: [
          {
            id: 'a',
            operatorName: null,
            action: 'update',
            entityType: 'member',
            createdAt: '2026-01-01',
          },
        ],
      });
    if (path.endsWith('/settings'))
      return ok({
        memberNameDisplay: init?.method === 'PATCH' ? 'last_name' : 'full_name',
      });
    return password === 'denied'
      ? denied(403, 'FORBIDDEN')
      : password === 'unknown'
        ? failure()
        : ok({ changed: true });
  });
  await render(<AdminSettings />);
  expect(body()).toContain('（未設定）');
  await pick(0, 'last_name');
  await click('表示名設定を保存');
  expect(body()).toContain('表示名設定を保存しました');
  await pick(1, 'admin');
  const updatePassword = async () => {
    const fields = textFields();
    const current = fields.findIndex(
      (field) => field.autocomplete === 'current-password',
    );
    const next = fields.findIndex(
      (field) => field.autocomplete === 'new-password',
    );
    await fill(current, 'fixture');
    await fill(next, 'fixture next');
    await click('パスワードを変更');
  };
  await updatePassword();
  expect(body()).toContain('拒否しました');
  password = 'unknown';
  await updatePassword();
  expect(body()).toContain('変更を確認できません');
  password = 'ok';
  await updatePassword();
  expect(body()).toContain('パスワードを変更しました');
  expect(
    calls.mock.calls.some(
      ([path]) => path === '/api/admin/logins/admin/password',
    ),
  ).toBe(true);
});

it('ignores obsolete audit responses and retries a failed current search', async () => {
  let finishOld!: (response: Response) => void;
  const old = new Promise<Response>((resolve) => {
    finishOld = resolve;
  });
  const entry = (operatorName: string) => ({
    id: operatorName,
    operatorName,
    loginId: null,
    action: 'update',
    entityType: 'member',
    entityId: 'm1',
    createdAt: '2026-12-05T15:00:00.000Z',
  });
  const result = (operatorName: string) =>
    ok({ entries: [entry(operatorName)], nextCursor: null });
  let reads = 0;
  mock(() => {
    reads += 1;
    return reads === 1
      ? old
      : reads === 2
        ? failure()
        : result('有効な検索結果');
  });
  await render(<AuditLogs />);
  expect(body()).toContain('変更履歴を読み込み中');
  await fill(0, '有効な検索結果');
  await submit();
  expect(body()).toContain('変更履歴を取得できませんでした');
  expect(host.querySelector('[role="alert"]')?.classList).toContain(
    'text-schedule-danger',
  );
  await act(async () => finishOld(result('古い検索結果')));
  expect(body()).not.toContain('古い検索結果');
  await click('再試行');
  expect(body()).toContain('有効な検索結果');
  expect(body()).toContain('2026/12/06 0:00:00');
  await fill(2, '2026-02-30');
  await submit();
  expect(body()).toContain('日付の形式・順序を確認してください');
  expect(host.querySelector('[role="alert"]')?.classList).toContain(
    'text-schedule-danger',
  );
  expect(reads).toBe(3);
});

it('shows and filters report, driver and team membership audit targets', async () => {
  const common = {
    operatorName: '架空担当',
    loginId: null,
    action: 'update',
    createdAt: '2026-12-05T15:00:00.000Z',
  };
  const calls: URLSearchParams[] = [];
  mock((path) => {
    calls.push(new URL(path, 'https://schedule.test').searchParams);
    return ok({
      entries: [
        { ...common, id: 'a', entityType: 'report', entityId: '2026-12' },
        {
          ...common,
          id: 'b',
          entityType: 'event_driver',
          entityId: 'driver-1',
        },
        {
          ...common,
          id: 'c',
          action: 'team_membership.promote',
          entityType: 'team_membership',
          entityId: 'd540b6d1-0842-4e05-ad25-baeb38772d09',
        },
        {
          ...common,
          id: 'd',
          action: 'team_membership.demote',
          entityType: 'team_membership',
          entityId: 'd540b6d1-0842-4e05-ad25-baeb38772d09',
        },
        {
          ...common,
          id: 'e',
          action: 'team_membership.transfer',
          entityType: 'team_membership',
          entityId: 'd540b6d1-0842-4e05-ad25-baeb38772d09',
        },
      ],
      nextCursor: null,
    });
  });
  await render(<AuditLogs />);
  expect(body()).toContain('帳票 · 2026-12');
  expect(body()).toContain('配車担当 · driver-1');
  expect(body()).toContain('管理権限の付与');
  expect(body()).toContain('管理権限の解除');
  expect(body()).toContain('オーナーの引き継ぎ');
  expect(body()).toContain('チーム所属 · d540b6d1-0842-4e05-ad25-baeb38772d09');
  for (const [kind, entityId] of [
    ['report', '2026-12'],
    ['event_driver', 'driver-1'],
    ['team_membership', 'd540b6d1-0842-4e05-ad25-baeb38772d09'],
  ]) {
    await pick(0, kind);
    await fill(1, entityId);
    await submit();
    expect(calls.at(-1)?.get('entityType')).toBe(kind);
    expect(calls.at(-1)?.get('entityId')).toBe(entityId);
  }
});

it('shows failed team settings reads separately', async () => {
  mock(failure);
  await render(<AdminSettings />);
  expect(body()).toContain('現在の設定を取得できませんでした');
  expect(body()).toContain('操作履歴を取得できませんでした');
});

it('renders event input, member selection, and reports a rejected save without navigation', async () => {
  const calls = vi.fn();
  mock((path, init) => {
    calls(path, init);
    if (path === '/api/members?status=active')
      return ok({
        nextCursor: 'm0',
        members: [],
      });
    if (path === '/api/members?status=active&cursor=m0')
      return ok({
        nextCursor: null,
        members: [
          {
            id: 'm1',
            lastName: '架空',
            firstName: '一',
            grade: 3,
            status: 'active',
          },
        ],
      });
    if (path === '/api/events/e/lunch-menus') return ok(menuList);
    if (path.includes('/admin/events/')) return ok(event);
    return denied();
  });
  await render(<ManageEvent id="e" />);
  expect(body()).toContain('予定編集');
  expect(body()).toContain('架空 一');
  await check(2);
  await check(2);
  await check(1);
  await pick(1, 'grades');
  expect(body()).toContain('対象条件');
  const target = [...host.querySelectorAll('label')].find((label) =>
    label.textContent?.includes('対象条件'),
  );
  await fill(
    textFields().findIndex((field) => field === target?.control),
    '3',
  );
  await fill(0, '新しい予定');
  await pick(0, 'meeting');
  await pick(2, 'cancelled');
  await submit();
  expect(body()).toContain('拒否しました');
  expect(
    calls.mock.calls.some(
      ([path, init]) => path === '/api/events/e' && init?.method === 'PATCH',
    ),
  ).toBe(true);
});

it('shows an unavailable event and blocks repeat creation after an unknown save', async () => {
  mock(failure);
  const requests = vi.mocked(fetch);
  await render(<ManageEvent id="absent" key="bad" />);
  expect(body()).toContain('予定と弁当の設定を読み込めませんでした');
  await render(<ManageEvent key="new" />);
  expect(body()).toContain('予定登録');
  await fill(0, '新規');
  await fill(1, '2026-12-20');
  await fill(2, '09:00');
  await fill(2, '');
  await submit();
  expect(body()).toContain('保存結果を確認できません');
  await submit();
  expect(
    requests.mock.calls.filter(
      ([path, options]) => path === '/api/events' && options?.method === 'POST',
    ),
  ).toHaveLength(1);
});

it.each([
  { modal: false, selected: [1, 3] },
  { modal: true, selected: [] },
])(
  'submits only the chosen registration lunch numbers ($modal)',
  async ({ modal, selected }) => {
    const requests = vi.fn();
    mock((path, init) => {
      requests(path, init);
      return denied();
    });
    if (modal) {
      await render(
        <ScheduleRegistration
          date="2026-12-20"
          onSaved={vi.fn()}
          dismiss={vi.fn()}
        />,
      );
    } else {
      await render(<ManageEvent />);
      await fill(1, '2026-12-20');
    }
    const numbers = [
      ...host.querySelectorAll<HTMLInputElement>('input[type=checkbox]'),
    ].filter((input) =>
      [...(input.labels ?? [])].some((label) =>
        /^#[1-5]$/.test(label.textContent?.trim() ?? ''),
      ),
    );
    expect(
      numbers.map((input) => input.labels?.[0]?.textContent?.trim()),
    ).toEqual(['#1', '#2', '#3', '#4', '#5']);
    expect(numbers.every(({ checked }) => checked)).toBe(true);
    expect(body()).not.toContain('弁当を有効にする');
    expect(body()).not.toContain('選択肢を追加');
    expect(body()).not.toContain('メニュー名（任意）');
    expect(body()).not.toContain('価格（円・任意）');
    for (const [index, input] of numbers.entries()) {
      if (!selected.includes(index + 1)) await act(async () => input.click());
    }
    await fill(0, '架空の予定');
    await submit();
    expect(requests).toHaveBeenCalledTimes(1);
    const [[path, options]] = requests.mock.calls;
    expect(path).toBe('/api/events');
    expect(options.method).toBe('POST');
    const payload = JSON.parse(options.body);
    expect(payload.lunchEnabled).toBe(selected.length > 0);
    if (selected.length) {
      expect(payload.eventLunchMenus).toEqual(
        numbers.map((_, index) => ({
          menuNumber: index + 1,
          enabled: selected.includes(index + 1),
          name: null,
          priceYen: null,
          description: null,
        })),
      );
    } else {
      expect(payload).not.toHaveProperty('eventLunchMenus');
    }
  },
);

it('requires the recurring inputs and sends the selected interval and weekdays', async () => {
  const calls = vi.fn();
  mock((path, init) => {
    calls(path, init);
    return denied();
  });
  await render(<ManageEvent />);
  await fill(0, '架空の定例練習');
  await fill(1, '2026-12-20');
  expect(body()).not.toContain('繰り返し終了日');
  await act(async () => {
    host
      .querySelector<HTMLInputElement>('input[type=radio][value=monthly]')
      ?.click();
  });
  expect(body()).toContain('第2月曜日');
  await submit();
  expect(calls).not.toHaveBeenCalled();
  expect(body()).toContain('繰り返しの曜日と終了日を確認してください');
  for (const weekday of ['月曜日', '日曜日']) {
    await act(async () => {
      const input = [
        ...host.querySelectorAll<HTMLInputElement>('input[type=checkbox]'),
      ].find((checkbox) =>
        [...(checkbox.labels ?? [])].some(
          (label) => label.textContent === weekday,
        ),
      );
      expect(input).toBeDefined();
      input!.click();
    });
  }
  const endDate = textFields().findIndex((input) =>
    [...(input.labels ?? [])].some((label) =>
      label.textContent?.includes('繰り返し終了日'),
    ),
  );
  await fill(endDate, '2027-03-31');
  await submit();
  expect(calls).toHaveBeenCalledTimes(1);
  const [[path, options]] = calls.mock.calls;
  expect(path).toBe('/api/events');
  expect(options.method).toBe('POST');
  expect(JSON.parse(options.body)).toMatchObject({
    eventDate: '2026-12-20',
    lunchEnabled: true,
    eventLunchMenus: [1, 2, 3, 4, 5].map((menuNumber) => ({
      menuNumber,
      enabled: true,
      name: null,
      priceYen: null,
      description: null,
    })),
    recurrence: {
      frequency: 'monthly',
      weekdays: [0, 1],
      endDate: '2027-03-31',
    },
  });
});

it('asks before the standalone event editor discards a draft', async () => {
  history.replaceState(
    null,
    '',
    '/admin/events/e?day=2026-12-20&kind=practice',
  );
  mock((path) => {
    if (path === '/api/me') return ok(session);
    if (path === '/api/account/teams') return ok({ teams: [] });
    if (path.startsWith('/api/admin/events/e'))
      return ok({ ...event, targetType: 'all', targetFilter: null });
    if (path === '/api/events/e/lunch-menus') return ok(menuList);
    return failure();
  });
  await render(<App />);
  await fill(0, '未保存の予定名');
  const cancel = [...host.querySelectorAll('a')].find(
    (link) => link.textContent === '回答に戻る',
  )!;
  expect(cancel.getAttribute('href')).toBe(
    '/events/e?day=2026-12-20&kind=practice',
  );
  await act(async () =>
    expect(
      cancel.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true }),
      ),
    ).toBe(false),
  );
  const dialog = host.querySelector('dialog[open]');
  expect(dialog?.textContent).toContain('保存していない予定の変更');
  await click('編集を続ける');
  expect(host.querySelector('dialog[open]')).toBeNull();
  expect(textFields()[0].value).toBe('未保存の予定名');
});

it.each([
  { type: 'grades', value: '7' },
  { type: 'grades', value: '1e0' },
  { type: 'grades', value: '1,1' },
  { type: 'groups', value: 'A,A' },
  { type: 'members', value: '' },
])(
  'rejects an invalid event target before submitting ($type $value)',
  async ({ type, value }) => {
    const writes = vi.fn();
    mock((path, init) => {
      if (init?.method === 'PATCH') {
        writes(path);
        return denied();
      }
      if (path.startsWith('/api/admin/events/e'))
        return ok({ ...event, targetType: 'all', targetFilter: null });
      if (path.startsWith('/api/members')) return ok({ members: [fixture] });
      if (path === '/api/events/e/lunch-menus') return ok(menuList);
      return failure();
    });
    await render(<ManageEvent id="e" />);
    await pick(1, type);
    if (value) await fill(textFields().length - 1, value);
    await submit();
    expect(writes).not.toHaveBeenCalled();
    expect(
      [...host.querySelectorAll('output[role="alert"]')]
        .map((node) => node.textContent)
        .join(' '),
    ).toMatch(/学年|グループ|選手/);
  },
);

it('retries the roster after the first management read fails', async () => {
  let available = false;
  mock((path) =>
    path.startsWith('/api/members') && available
      ? ok({ members: [fixture] })
      : failure(),
  );
  await render(<ManageMembers />);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    '一覧を取得できませんでした',
  );
  available = true;
  await click('選手一覧を再取得');
  expect(
    host.querySelector('ul[aria-label="選手一覧"]')?.textContent,
  ).toContain('架空 選手');
});

it('retries an unavailable target picker while keeping the saved selection', async () => {
  let accessible = false;
  mock((path) => {
    if (path.startsWith('/api/members'))
      return accessible ? ok({ members: [fixture] }) : failure();
    if (path.startsWith('/api/admin/events/e')) return ok(event);
    if (path === '/api/events/e/lunch-menus') return ok(menuList);
    return failure();
  });
  await render(<ManageEvent id="e" />);
  expect(
    [...host.querySelectorAll('[role="alert"]')].map(
      (node) => node.textContent,
    ),
  ).toContain('選手を取得できませんでした。');
  accessible = true;
  await click('対象選手を再取得');
  expect(
    host.querySelector<HTMLInputElement>(
      'fieldset fieldset input[type="checkbox"]',
    )?.checked,
  ).toBe(true);
});

it('retries settings and audit separately and reads back settings after saving', async () => {
  let settingsReads = 0;
  let auditReads = 0;
  const writes = vi.fn();
  mock((path, init) => {
    if (path.endsWith('/settings')) {
      if (init?.method === 'PATCH') {
        writes(init.body);
        return ok({ memberNameDisplay: 'last_name' });
      }
      return ++settingsReads === 1
        ? failure()
        : ok({ memberNameDisplay: 'full_name' });
    }
    if (path.endsWith('/audit-logs'))
      return ++auditReads === 1 ? failure() : ok({ entries: [] });
    return failure();
  });
  await render(<AdminSettings />);
  expect(body()).toContain('現在の設定を取得できませんでした');
  expect(body()).toContain('操作履歴を取得できませんでした');
  await click('表示名設定を再取得');
  expect(settingsReads).toBe(2);
  expect(auditReads).toBe(1);
  await click('操作履歴を再取得');
  expect(auditReads).toBe(2);
  expect(settingsReads).toBe(2);
  await pick(0, 'last_name');
  await click('表示名設定を保存');
  expect(writes).toHaveBeenCalledTimes(1);
  expect(settingsReads).toBe(3);
  expect(host.querySelector('select')?.value).toBe('full_name');
});

it('shows the authoritative settings after an ambiguous save', async () => {
  let reads = 0;
  mock((path, init) => {
    if (!path.endsWith('/settings')) return failure();
    if (init?.method === 'PATCH') return failure();
    reads++;
    return ok({ memberNameDisplay: 'full_name' });
  });
  await render(<AdminSettings />);
  await pick(0, 'last_name');
  await click('表示名設定を保存');
  expect(reads).toBe(2);
  expect(host.querySelector('select')?.value).toBe('full_name');
  expect(body()).toContain('保存結果を確認できなかった');
});

it('sends the loaded edit baseline and preserves the original roster during bulk edits', async () => {
  const writes = vi.fn();
  const editBaseline = 'a'.repeat(64);
  const responseDeadline = '2026-12-20T01:12:34.123456Z';
  mock((path, init) => {
    if (path === '/api/admin/events/e?includeRecurrence=1')
      return ok({
        ...event,
        recurrenceId: 'fixture-series',
        editBaseline,
        responseDeadline,
      });
    if (path === '/api/members?status=active')
      return ok({ members: [fixture] });
    if (path === '/api/events/e/lunch-menus') return ok(menuList);
    writes(path, init);
    return denied(409, 'VERSION_CONFLICT');
  });
  await render(<ManageEvent id="e" />);
  expect(body()).not.toContain('回答期限');
  expect(body()).not.toContain('終了時刻');
  expect(
    host.querySelector<HTMLInputElement>('input[type=radio][value=single]')
      ?.checked,
  ).toBe(true);
  await pick(1, 'grades');
  expect(body()).toContain('対象条件（カンマ区切り）');
  await fill(textFields().length - 1, '2');
  await submit();
  const single = JSON.parse(writes.mock.calls[0][1].body);
  expect(single.targetType).toBe('grades');
  expect(single).not.toHaveProperty('responseDeadline');
  expect(single).toHaveProperty('editBaseline', editBaseline);
  expect(single).not.toHaveProperty('recurrenceScope');
  expect(single).not.toHaveProperty('recurrenceId');
  await act(async () => {
    host
      .querySelector<HTMLInputElement>('input[type=radio][value=following]')!
      .click();
  });
  expect(body()).not.toContain('対象条件（カンマ区切り）');
  expect(body()).toContain('対象選手は予定ごとに維持されます');
  await fill(0, '変更後の定例練習');
  await submit();
  expect(writes).toHaveBeenCalledTimes(2);
  const [path, options] = writes.mock.calls[1];
  expect(path).toBe('/api/events/e');
  expect(options.method).toBe('PATCH');
  const payload = JSON.parse(options.body);
  expect(payload).toMatchObject({
    title: '変更後の定例練習',
    targetType: 'members',
    targetFilter: ['m1'],
    recurrenceScope: 'following',
    editBaseline,
  });
  expect(payload).not.toHaveProperty('recurrenceId');
  expect(payload).not.toHaveProperty('recurrence');
  expect(body()).toContain(
    '予定を再読み込みしてから、変更をやり直してください',
  );
});

it('requires reloading before bulk edits when the edit baseline is missing', async () => {
  const writes = vi.fn();
  mock((path, init) => {
    if (path === '/api/admin/events/e?includeRecurrence=1')
      return ok({
        ...event,
        targetType: 'all',
        recurrenceId: 'fixture-series',
      });
    if (path === '/api/events/e/lunch-menus') return ok(menuList);
    writes(path, init);
    return denied();
  });
  await render(<ManageEvent id="e" />);
  await act(async () => {
    host
      .querySelector<HTMLInputElement>('input[type=radio][value=all]')!
      .click();
  });
  await submit();
  expect(writes).not.toHaveBeenCalled();
  expect(body()).toContain('予定を再読み込みしてからまとめて編集してください');
});

it('supports member creation, edit cancellation, and corrected CSV readback', async () => {
  let invalid = true;
  let rejectMember = true;
  mock((path, init) => {
    if (path === '/api/members' && !init?.method)
      return ok({ members: [fixture] });
    if (path === '/api/members')
      return rejectMember
        ? denied(422, 'VALIDATION_ERROR', { activeMemberLimit: 500 })
        : ok({ id: 'm2' });
    if (path.includes('/import')) {
      if (invalid)
        return denied(422, 'VALIDATION_ERROR', {
          rows: [{ row: 2, message: '入力不正' }],
        });
      if (String(init?.body).includes('true'))
        return ok({ members: [fixture] });
      return ok({ count: 1 });
    }
    return failure();
  });
  await render(<ManageMembers />);
  await fill(0, '不存在');
  expect(body()).not.toContain('架空 選手を編集');
  await fill(0, '');
  await click('架空 選手を編集');
  expect(document.querySelector('dialog[open]')?.textContent).toContain(
    '選手編集',
  );
  await click('編集を取り消す');
  await click('選手を登録');
  expect(body()).toContain('選手登録');
  await fill(1, '架空');
  await fill(2, '新規');
  await fill(7, '4');
  await pick(0, 'active');
  await submit();
  const dialog = document.querySelector('dialog[open]');
  expect(dialog?.querySelector('[role="alert"]')?.textContent).toBe(
    '在籍中の選手は500人まで登録できます。',
  );
  expect((dialog?.querySelectorAll('input')[1] as HTMLInputElement).value).toBe(
    '新規',
  );
  rejectMember = false;
  await submit();
  expect(body()).not.toContain('選手登録');
  await fill(1, '姓,名,学年\n架空,確認,9');
  await click('CSVをプレビュー');
  expect(body()).toContain('2行目: 入力不正');
  invalid = false;
  await fill(1, '姓,名,学年\n架空,確認,2');
  await click('CSVをプレビュー');
  expect(body()).toContain('確認: 1件');
  await click('CSV確認を取り消す');
  await click('CSVをプレビュー');
  await click('CSVを確定');
  expect(body()).toContain('1件を登録しました');
});

it('keeps schedule deletion locked until its result and permits retry after rejection', async () => {
  let release!: (response: Response) => void;
  const held = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const remove = vi.fn().mockReturnValueOnce(held).mockImplementation(denied);
  const save = vi.fn(denied);
  mock((path, init) => {
    if (path.startsWith('/api/admin/events/e')) return ok(event);
    if (path === '/api/events/e/lunch-menus') return ok(menuList);
    if (path === '/api/members') return ok({ members: [fixture] });
    if (init?.method === 'DELETE') return remove();
    if (init?.method === 'PATCH') return save();
    throw new Error(`Unexpected path: ${path}`);
  });
  await render(<ManageEvent id="e" />);
  await click('予定を削除');
  const confirm = findButton('確定する')!;
  await act(async () => {
    confirm.click();
    confirm.click();
  });
  expect(remove).toHaveBeenCalledTimes(1);
  expect(confirm.getAttribute('aria-busy')).toBe('true');
  await click('取り消す');
  expect(document.querySelector('dialog[open]')).not.toBeNull();
  await submit();
  expect(save).not.toHaveBeenCalled();
  await act(async () => release(denied()));
  expect(document.querySelector('dialog[open]')).toBeNull();
  expect(body()).toContain('拒否しました');
  await click('予定を削除');
  await click('確定する');
  expect(remove).toHaveBeenCalledTimes(2);
});

it('locks the CSV text and retains its preview if the import is rejected', async () => {
  let release!: (response: Response) => void;
  const held = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const commit = vi
    .fn()
    .mockReturnValueOnce(held)
    .mockReturnValueOnce(ok({ count: 1 }));
  const preview = vi.fn(() => ok({ members: [fixture] }));
  const previewGrades = vi.fn(() => ok({ confirmation: 'fixture', count: 1 }));
  const csv = '姓,名,学年\n架空,選手,2';
  mock((path, init) => {
    if (path === '/api/members') return ok({ members: [] });
    if (path === '/api/members/advance-grades') return previewGrades();
    if (path === '/api/members/import')
      return JSON.parse(String(init?.body)).preview
        ? preview()
        : commit(init?.body);
    throw new Error(`Unexpected path: ${path}`);
  });
  await render(<ManageMembers />);
  await fill(1, csv);
  await click('CSVをプレビュー');
  const confirm = findButton('CSVを確定')!;
  await act(async () => {
    confirm.click();
    confirm.click();
  });
  expect(commit).toHaveBeenCalledTimes(1);
  expect(confirm.isConnected).toBe(true);
  expect(confirm.getAttribute('aria-busy')).toBe('true');
  expect(host.querySelector('textarea')?.readOnly).toBe(true);
  await click('CSVをプレビュー');
  await click('CSV確認を取り消す');
  await click('学年一括更新');
  expect(preview).toHaveBeenCalledTimes(1);
  expect(previewGrades).not.toHaveBeenCalled();
  expect(body()).toContain('確認: 1件');

  await act(async () => release(denied()));
  expect(host.querySelector('textarea')?.value).toBe(csv);
  expect(host.querySelector('textarea')?.readOnly).toBe(false);
  expect(body()).toContain('拒否しました');
  await click('学年一括更新');
  expect(previewGrades).toHaveBeenCalledTimes(1);
  await click('CSVを確定');
  expect(commit).toHaveBeenCalledTimes(1);
  await click('取り消す');
  await click('CSVを確定');
  expect(commit.mock.calls).toEqual([
    [JSON.stringify({ csv, preview: false })],
    [JSON.stringify({ csv, preview: false })],
  ]);
  expect(body()).toContain('1件を登録しました');
});

it('locks the grade confirmation while processing and allows a fresh preview after rejection', async () => {
  let release!: (response: Response) => void;
  const held = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const commit = vi
    .fn()
    .mockReturnValueOnce(held)
    .mockReturnValueOnce(ok({ count: 1 }));
  const preview = vi.fn(() => ok({ confirmation: 'fixture', count: 1 }));
  mock((path, init) => {
    if (path === '/api/members') return ok({ members: [fixture] });
    if (path === '/api/members/advance-grades')
      return JSON.parse(String(init?.body)).preview ? preview() : commit();
    throw new Error(`Unexpected path: ${path}`);
  });
  await render(<ManageMembers />);
  await click('学年一括更新');
  const confirm = findButton('確定する')!;
  await act(async () => {
    confirm.click();
    confirm.click();
  });
  expect(commit).toHaveBeenCalledTimes(1);
  expect(confirm.getAttribute('aria-busy')).toBe('true');
  await click('取り消す');
  expect(document.querySelector('dialog[open]')).not.toBeNull();
  await click('学年一括更新');
  expect(preview).toHaveBeenCalledTimes(1);
  await act(async () => release(denied()));
  expect(document.querySelector('dialog[open]')).toBeNull();
  expect(body()).toContain('拒否しました');
  await click('学年一括更新');
  await click('確定する');
  expect(preview).toHaveBeenCalledTimes(2);
  expect(commit).toHaveBeenCalledTimes(2);
});

it('reconciles an unconfirmed promotion with the selected team roster before reporting the role', async () => {
  const target = {
    accountId: 'target-account',
    loginName: 'fixture-guest',
    revision: 'fixture-revision',
    isOwner: false,
  };
  const readTeams: string[] = [];
  const patch = vi.fn();
  setActiveTeam('other-team');
  mock((path, init) => {
    if (path === '/api/admin/team-memberships') {
      const team = (init?.headers as Record<string, string>)['X-Team-Context'];
      readTeams.push(team);
      if (readTeams.length === 2) return failure();
      return ok({
        ownerStatus: 'owner',
        members: [
          { ...target, role: readTeams.length > 2 ? 'admin' : 'general' },
        ],
      });
    }
    if (path === '/api/admin/team-memberships/target-account') {
      patch(init);
      return failure();
    }
    throw new Error(`Unexpected path: ${path}`);
  });
  await render(<TeamMemberships teamId="fixture-team" />);
  expect(body()).toContain('fixture-guest（一般）');
  expect(body()).not.toContain('管理者にする');

  await render(
    <TeamMemberships teamId="fixture-team" promotionTeamName="架空チーム" />,
  );
  await click('fixture-guest を管理者にする');
  const dialog = document.querySelector('dialog[open]');
  expect(dialog?.textContent).toContain('架空チーム');
  expect(dialog?.textContent).toContain('fixture-guest');
  await click('昇格を確定');
  expect(patch).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Team-Context': 'fixture-team',
      },
      body: JSON.stringify({
        action: 'promote',
        expectedRole: 'general',
        revision: 'fixture-revision',
      }),
    }),
  );
  expect(body()).toContain('現在の権限を確認できません');
  expect(body()).not.toContain('fixture-guest（一般）');
  expect(body()).not.toContain('管理者にしました');

  await click('所属一覧を再取得');
  expect(body()).toContain('fixture-guest（管理者）');
  expect(body()).toContain('fixture-guest の現在の権限は管理者です');
  expect(body()).not.toContain('管理者にしました');
  expect(body()).toContain('一般に戻す');
  expect(readTeams).toEqual(['fixture-team', 'fixture-team', 'fixture-team']);
});

const ownerMember = {
  accountId: 'owner-account',
  loginName: 'fixture-owner',
  role: 'admin',
  revision: 'owner-revision',
  isOwner: true,
};
const managerMember = {
  accountId: 'manager-account',
  loginName: 'fixture-manager',
  role: 'admin',
  revision: 'manager-revision',
  isOwner: false,
};

it.each(['managed', 'unset'])(
  'keeps the %s roster and invitations available without owner controls',
  async (ownerStatus) => {
    mock(() => ok({ ownerStatus, members: [managerMember] }));
    await render(
      <TeamMemberships teamId="fixture-team" promotionTeamName="架空チーム" />,
    );
    expect(body()).toContain('fixture-manager（管理者）');
    expect(findButton('一般メンバーの招待コードを発行')).toBeDefined();
    expect(findButton('fixture-manager を一般に戻す')).toBeUndefined();
    expect(findButton('fixture-manager をチームから外す')).toBeUndefined();
    expect(findButton('fixture-manager にオーナーを引き継ぐ')).toBeUndefined();
    expect(body()?.includes('オーナー未設定')).toBe(ownerStatus === 'unset');
  },
);

it('refreshes a stale demotion and removes an administrator only after confirmation', async () => {
  let current = managerMember;
  let removed = false;
  const mutation = vi.fn();
  mock((path, init) => {
    if (path === '/api/admin/team-memberships')
      return ok({
        ownerStatus: 'owner',
        members: removed ? [ownerMember] : [ownerMember, current],
      });
    mutation(
      init?.method,
      JSON.parse(String(init?.body)),
      new Headers(init?.headers).get('X-Team-Context'),
    );
    if (init?.method === 'PATCH') {
      current = { ...managerMember, revision: 'fresh-revision' };
      return denied(409, 'VERSION_CONFLICT');
    }
    removed = true;
    return ok({ removed: true });
  });
  await render(
    <TeamMemberships teamId="fixture-team" promotionTeamName="架空チーム" />,
  );
  expect(body()).toContain('fixture-owner（オーナー）');
  expect(findButton('fixture-owner をチームから外す')).toBeUndefined();
  await click('fixture-manager を一般に戻す');
  await click('キャンセル');
  expect(mutation).not.toHaveBeenCalled();
  await click('fixture-manager を一般に戻す');
  await click('降格を確定');
  expect(body()).toContain('拒否しました');
  expect(mutation).toHaveBeenNthCalledWith(
    1,
    'PATCH',
    { action: 'demote', expectedRole: 'admin', revision: 'manager-revision' },
    'fixture-team',
  );
  await click('fixture-manager をチームから外す');
  await click('所属解除を確定');
  expect(mutation).toHaveBeenNthCalledWith(
    2,
    'DELETE',
    { expectedRole: 'admin', revision: 'fresh-revision' },
    'fixture-team',
  );
  expect(body()).not.toContain('fixture-manager（管理者）');
  expect(body()).toContain('fixture-manager をチームから外しました');
});

it('keeps the roster and requires fresh password entry after transfer is rejected', async () => {
  const transfer = vi.fn();
  mock((path, init) => {
    if (path === '/api/admin/team-memberships')
      return ok({
        ownerStatus: 'owner',
        members: [ownerMember, managerMember],
      });
    transfer(init?.body);
    return denied(403, 'FORBIDDEN');
  });
  await render(
    <TeamMemberships teamId="fixture-team" promotionTeamName="架空チーム" />,
  );
  await click('fixture-manager にオーナーを引き継ぐ');
  await fill(0, 'synthetic wrong password');
  await click('引き継ぎを確定');
  expect(transfer).toHaveBeenCalledTimes(1);
  expect(body()).toContain('拒否しました');
  expect(body()).toContain('fixture-owner（オーナー）');
  expect(body()).toContain('fixture-manager（管理者）');
  await click('fixture-manager にオーナーを引き継ぐ');
  expect(textFields()[0].value).toBe('');
  await click('キャンセル');
  expect(transfer).toHaveBeenCalledTimes(1);
});

it.each(['acknowledged', 'lost'])(
  'reads the same-team roster after re-entry following a %s transfer',
  async (outcome) => {
    if (outcome === 'lost') {
      const blocked = () => {
        throw new Error('storage disabled');
      };
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
    }
    let transferred = false;
    let signedIn = true;
    const mutation = vi.fn();
    const rosterTeams: string[] = [];
    history.replaceState(null, '', '/settings');
    mock((path, init) => {
      if (path === '/api/me') return ok({ ...session, personal: true });
      if (path === '/api/auth/login') {
        signedIn = true;
        return ok({ ...session, personal: true });
      }
      if (path === '/api/account/teams')
        return ok({ teams: [{ ...session, teamName: '架空チーム' }] });
      if (path === '/api/admin/team-memberships') {
        rosterTeams.push(
          new Headers(init?.headers).get('X-Team-Context') ?? '',
        );
        if (!signedIn) return denied(401, 'UNAUTHORIZED');
        return ok({
          ownerStatus: transferred ? 'managed' : 'owner',
          members: [
            { ...ownerMember, isOwner: !transferred },
            { ...managerMember, isOwner: transferred },
          ],
        });
      }
      if (path === '/api/admin/team-memberships/manager-account') {
        mutation(JSON.parse(String(init?.body)));
        transferred = true;
        signedIn = false;
        return outcome === 'lost' ? failure() : ok({ transferred: true });
      }
      return failure();
    });
    await render(<App />);
    await click('fixture-manager にオーナーを引き継ぐ');
    expect(document.querySelector('dialog[open]')?.textContent).toContain(
      '再ログイン',
    );
    expect(findButton('引き継ぎを確定')).toBeDefined();
    await click('引き継ぎを確定');
    expect(mutation).not.toHaveBeenCalled();
    await fill(
      textFields().findIndex((field) => field.type === 'password'),
      'synthetic password',
    );
    await click('引き継ぎを確定');
    expect(mutation).toHaveBeenCalledExactlyOnceWith({
      action: 'transfer',
      expectedRole: 'admin',
      revision: 'manager-revision',
      password: 'synthetic password',
    });
    expect(host.querySelector('h1')?.textContent).toBe('ログイン');
    expect(body()).not.toContain('fixture-manager（オーナー）');
    expect(textFields()[1].value).toBe('');
    await fill(0, 'fixture-owner');
    await fill(1, 'synthetic password');
    await submit();
    expect(body()).toContain('fixture-manager（オーナー）');
    expect(body()).toContain('fixture-owner（管理者）');
    expect(body()).toContain('fixture-manager が現在のオーナーです');
    expect(findButton('fixture-owner をチームから外す')).toBeUndefined();
    expect(rosterTeams.every((team) => team === 'fixture-team')).toBe(true);
  },
);

it('prevents resending after an unconfirmed member save and reloads on dismissal', async () => {
  const writes = vi.fn();
  const reads = vi.fn();
  mock((path, init) => {
    if (path === '/api/members' && !init?.method) {
      reads();
      if (reads.mock.calls.length === 2) return failure();
      return ok({ members: writes.mock.calls.length ? [fixture] : [] });
    }
    if (path === '/api/members') {
      writes();
      return failure();
    }
    if (path.startsWith('/api/admin/operations/')) return failure();
    throw new Error(`Unexpected path: ${path}`);
  });
  await render(<ManageMembers />);
  await click('選手を登録');
  await fill(1, fixture.lastName);
  await fill(2, fixture.firstName);
  await submit();
  expect(body()).toContain('保存結果を確認できませんでした');
  expect(textFields()[1].value).toBe(fixture.lastName);
  await submit();
  expect(writes).toHaveBeenCalledTimes(1);
  expect(reads).toHaveBeenCalledTimes(1);
  await click('一覧を再取得して閉じる');
  expect(reads).toHaveBeenCalledTimes(2);
  expect(body()).toContain('一覧を取得できませんでした');
  const register = [...host.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === '選手を登録',
  );
  expect(register?.getAttribute('aria-disabled')).toBe('true');
  expect(findButton('学年一括更新')?.getAttribute('aria-disabled')).toBe(
    'true',
  );
  await click('選手を登録');
  expect(document.querySelector('dialog[open]')).toBeNull();
  await click('選手一覧を再取得');
  expect(reads).toHaveBeenCalledTimes(3);
  expect(body()).toContain('架空 選手を編集');
  expect(register?.getAttribute('aria-disabled')).toBeNull();
});

it('does not invalidate a fresh session when an older request returns unauthorized', async () => {
  history.replaceState(null, '', '/admin/events/new');
  let release!: (response: Response) => void;
  const stale = new Promise<Response>((resolve) => {
    release = resolve;
  });
  mock((path) => {
    if (path === '/api/me' || path === '/api/auth/login') return ok(session);
    if (path === '/api/auth/logout') return ok({ loggedOut: true });
    if (path === '/api/members') return stale;
    return ok({ members: [] });
  });
  await render(<App />);
  const staleRequest = api.members().catch(() => undefined);
  await click('メニュー');
  await act(async () => {
    const item = [
      ...document.querySelectorAll<HTMLElement>('[role=menuitem]'),
    ].find((node) => node.textContent?.trim() === 'ログアウト');
    expect(item).toBeDefined();
    item!.click();
  });
  await fill(0, 'new fixture');
  await fill(1, 'new passphrase');
  await submit();
  expect(body()).toContain('予定登録');
  await act(async () => {
    release(denied(401, 'UNAUTHORIZED'));
    await staleRequest;
  });
  expect(body()).toContain('予定登録');
});

it('loads the monthly report, retries after a failure, and clears rows when the month changes', async () => {
  history.replaceState(null, '', '/reports');
  let requestedMonth = '';
  let attempts = 0;
  mock((path) => {
    if (path === '/api/me') return ok({ ...session, role: 'general' });
    const month = /^\/api\/reports\/monthly\?month=(.+)$/.exec(path)?.[1];
    if (!month) throw new Error(`Unexpected path: ${path}`);
    requestedMonth ||= month;
    if (month !== requestedMonth) return ok({ month, members: [] });
    if (++attempts === 1) return failure();
    return ok({
      month,
      members: [
        {
          memberId: 'm1',
          name: '架空 一郎',
          grade: 3,
          total: 4,
          present: 2,
          absent: 1,
          unanswered: 1,
          attendanceRate: 0.5,
        },
        {
          memberId: 'm2',
          name: '架空 次郎',
          grade: 3,
          total: 1,
          present: 0,
          absent: 1,
          unanswered: 0,
          attendanceRate: 0,
        },
        {
          memberId: 'm3',
          name: '架空 三郎',
          grade: 3,
          total: 1,
          present: 0,
          absent: 0,
          unanswered: 1,
          attendanceRate: null,
        },
      ],
    });
  });
  await render(<App />);
  expect(body()).toContain('月間集計を取得できませんでした');

  await click('再試行');
  const rows = [...host.querySelectorAll('tbody tr')];
  for (const [index, [name, rate]] of [
    ['架空 一郎', '50%'],
    ['架空 次郎', '0%'],
    ['架空 三郎', '―'],
  ].entries()) {
    expect(rows[index].textContent).toContain(name);
    expect(rows[index].lastElementChild?.textContent).toBe(rate);
  }

  await click('前月');
  expect(body()).toContain('対象の予定はありません');
  expect(body()).not.toContain('架空 一郎');
  await click('今月');
  expect(body()).toContain('架空 一郎');
});

it('uses independent native time inputs for meeting and start times', async () => {
  mock(failure);
  await render(<ManageEvent />);
  const times = Array.from(
    host.querySelectorAll<HTMLInputElement>('input[type=time]'),
  );
  expect(times.map((time) => time.labels?.[0]?.textContent)).toEqual([
    '集合時刻',
    '開始時刻',
  ]);
});
