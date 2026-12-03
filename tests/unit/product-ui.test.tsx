// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { Login } from '../../src/client/pages/Login';
import { AdminSettings } from '../../src/client/pages/AdminSettings';
import { AuditLogs } from '../../src/client/pages/AuditLogs';
import { ManageEvent } from '../../src/client/pages/ManageEvent';
import { ManageMembers } from '../../src/client/pages/ManageMembers';
import { Settings } from '../../src/client/pages/Settings';
import { App } from '../../src/client/App';
import { api } from '../../src/client/api/client';
import { EventDrivers } from '../../src/client/components/EventDrivers';
import {
  activeOperator,
  preferredRows,
  readDevice,
  setActiveTeam,
  writeDevice,
} from '../../src/client/hooks/device-settings';

let root: Root, host: HTMLElement;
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
const click = async (label: string) =>
  act(async () => {
    const button = [...host.querySelectorAll('button')].find(
      (e) =>
        e.textContent?.trim() === label ||
        e.getAttribute('aria-label') === label,
    );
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
  host = document.createElement('section');
  document.body.appendChild(host);
  root = createRoot(host);
  localStorage.clear();
  setActiveTeam();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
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
  await fill(0, 'fixture');
  await fill(1, 'fixture next');
  await submit();
  expect(body()).toContain('拒否しました');
  password = 'unknown';
  await submit();
  expect(body()).toContain('変更を確認できません');
  password = 'ok';
  await submit();
  expect(body()).toContain('パスワードを変更しました');
  expect(
    calls.mock.calls.some(([path]) => path.includes('/admin/password')),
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

it('shows and filters report and driver audit targets', async () => {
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
      ],
      nextCursor: null,
    });
  });
  await render(<AuditLogs />);
  expect(body()).toContain('帳票 · 2026-12');
  expect(body()).toContain('配車担当 · driver-1');
  for (const [kind, entityId] of [
    ['report', '2026-12'],
    ['event_driver', 'driver-1'],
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

it('stores team-scoped child filters, preserves other teams, and tolerates disabled storage', async () => {
  mock(() =>
    ok({
      members: [
        { id: 'm1', name: '架空一' },
        { id: 'm2', name: '架空二' },
      ],
    }),
  );
  await render(
    <Settings teamId="settings-test" mode="system" onChange={vi.fn()} />,
  );
  await fill(0, '架空の保護者');
  await check(0);
  await check(1);
  await check(0);
  await check(2);
  await click('端末設定を保存');
  expect(body()).toContain('この端末に保存しました');
  const settings = readDevice('settings-test');
  expect(settings.childIds).toEqual(['m2']);
  expect(readDevice('other').childIds).toEqual([]);
  setActiveTeam('settings-test');
  expect(activeOperator()).toBe('架空の保護者');
  const rows = [{ memberId: 'm1' }, { memberId: 'm2' }];
  expect(preferredRows(rows, settings)).toEqual([...rows].reverse());
  expect(preferredRows(rows, { ...settings, only: true })).toEqual([rows[1]]);
  await fill(0, '長'.repeat(21));
  await click('端末設定を保存');
  expect(body()).toContain('操作者名・選手の選択数を確認してください');
  const memoryKey = 'musasabi-device:memory-only';
  expect(localStorage.getItem(memoryKey)).toBeNull();
  const blockedWrite = vi
    .spyOn(Storage.prototype, 'setItem')
    .mockImplementation(() => {
      throw new Error('unavailable');
    });
  const memoryOnly = { ...settings, only: true, operator: '代理' };
  expect(writeDevice('memory-only', memoryOnly)).toBe(true);
  expect(blockedWrite).toHaveBeenCalledWith(
    memoryKey,
    JSON.stringify(memoryOnly),
  );
  expect(localStorage.getItem(memoryKey)).toBeNull();
  expect(readDevice('memory-only')).toEqual(memoryOnly);
  expect(preferredRows(rows, readDevice('memory-only'))).toEqual([rows[1]]);
  expect(readDevice('settings-test')).toEqual(settings);
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('unavailable');
  });
  expect(readDevice('new-team').childIds).toEqual([]);
});

it('renders event input, member selection, and reports a rejected save without navigation', async () => {
  const calls = vi.fn();
  mock((path, init) => {
    calls(path, init);
    if (path.includes('/choices') || path.includes('member-choices'))
      return ok({ members: [{ id: 'm1', name: '架空一' }] });
    if (path.includes('/admin/events/')) return ok(event);
    return denied();
  });
  await render(<ManageEvent id="e" />);
  expect(body()).toContain('予定編集');
  expect(body()).toContain('架空一');
  await check(2);
  await check(2);
  await check(1);
  await pick(1, 'grades');
  expect(body()).toContain('対象条件');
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

it('shows an unavailable event and creates a draft with optional fields', async () => {
  mock(failure);
  await render(<ManageEvent id="absent" key="bad" />);
  expect(body()).toContain('予定を読み込めませんでした');
  await render(<ManageEvent key="new" />);
  expect(body()).toContain('予定登録');
  await fill(0, '新規');
  await fill(1, '2026-12-20');
  await fill(2, '09:00');
  await fill(2, '');
  await submit();
  expect(body()).toContain('保存結果を確認できません');
});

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
    recurrence: {
      frequency: 'monthly',
      weekdays: [0, 1],
      endDate: '2027-03-31',
    },
  });
});

it('sends the loaded edit baseline only for bulk edits and preserves the original roster', async () => {
  const writes = vi.fn();
  const editBaseline = 'a'.repeat(64);
  mock((path, init) => {
    if (path === '/api/admin/events/e?includeRecurrence=1')
      return ok({ ...event, recurrenceId: 'fixture-series', editBaseline });
    if (path.includes('/account/member-choices'))
      return ok({ members: [{ id: 'm1', name: '架空一' }] });
    writes(path, init);
    return denied(409, 'VERSION_CONFLICT');
  });
  await render(<ManageEvent id="e" />);
  expect(
    host.querySelector<HTMLInputElement>('input[type=radio][value=single]')
      ?.checked,
  ).toBe(true);
  await pick(1, 'grades');
  expect(body()).toContain('対象条件（カンマ区切り）');
  await submit();
  const single = JSON.parse(writes.mock.calls[0][1].body);
  expect(single.targetType).toBe('grades');
  expect(single).not.toHaveProperty('editBaseline');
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
  mock((path, init) => {
    if (path === '/api/members' && !init?.method)
      return ok({ members: [fixture] });
    if (path === '/api/members') return ok({ id: 'm2' });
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
  expect(body()).toContain('選手編集');
  await click('編集を取り消す');
  await click('選手を登録');
  expect(body()).toContain('選手登録');
  await fill(1, '架空');
  await fill(2, '新規');
  await fill(7, '4');
  await pick(0, 'inactive');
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
  await click('ログアウト');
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

it('validates driver registration and reads the saved row before presenting it', async () => {
  const draft = { displayName: '架空 運転手', seats: 4 };
  const saved = { id: 'driver', ...draft, version: 1 };
  let drivers: (typeof saved)[] = [];
  let submitted = 0;
  let allocated = false;
  const passenger = { id: 'member', name: '架空 乗合希望' };
  mock((path, init) => {
    if (path === '/api/events/e/carpool-plan') {
      if (init?.method === 'POST') allocated = true;
      return ok({
        editable: true,
        status: allocated ? 'current' : 'empty',
        drivers: drivers.map((driver) => ({
          ...driver,
          passengers: allocated ? [passenger] : [],
        })),
        unassigned: allocated ? [] : [passenger],
      });
    }
    expect(path).toBe('/api/events/e/drivers');
    if (init?.method === 'POST') {
      submitted += 1;
      expect(JSON.parse(String(init.body))).toEqual(draft);
      drivers = [saved];
      return ok({ id: saved.id });
    }
    return ok({ editable: true, drivers });
  });
  await render(<EventDrivers eventId="e" online planVersion={0} />);
  expect(body()).toContain('登録済みの運転手はいません。');
  await click('運転手を登録');
  await fill(0, '架空 運転手');
  await fill(1, '0');
  await submit();
  expect(body()).toContain('1以上の空席数');
  expect(submitted).toBe(0);
  await fill(1, '4');
  await submit();
  expect(submitted).toBe(1);
  expect(body()).toContain('空席 4席');
  expect(textFields()).toHaveLength(0);
  expect(body()).toContain('未割り当て 1人');
  await click('自動で割り当て');
  expect(body()).toContain('架空 運転手（1/4席）');
  expect(body()).toContain('未割り当て 0人');
});

it('refreshes a conflicted driver edit and shows read-only entries after cancellation of the event', async () => {
  const driver = {
    id: 'driver',
    displayName: '架空 運転手',
    seats: 2,
    version: 1,
  };
  let enabled = true;
  let unavailable = true;
  mock((path, init) => {
    if (path === '/api/events/e/carpool-plan')
      return ok({
        editable: enabled,
        status: 'empty',
        drivers: [],
        unassigned: [],
      });
    if (init?.method === 'PATCH') {
      expect(path).toBe('/api/events/e/drivers/driver');
      expect(JSON.parse(String(init.body))).toEqual({
        version: 1,
        displayName: '架空 運転手',
        seats: 3,
      });
      enabled = false;
      driver.seats = 5;
      driver.version = 2;
      return denied(409, 'VERSION_CONFLICT');
    }
    expect(path).toBe('/api/events/e/drivers');
    return unavailable
      ? failure()
      : ok({ editable: enabled, drivers: [driver] });
  });
  await render(<EventDrivers eventId="e" online planVersion={0} />);
  expect(body()).toContain('運転手一覧を取得できませんでした');
  unavailable = false;
  await click('一覧を再取得');
  await click('変更');
  await fill(1, '3');
  await submit();
  expect(body()).toContain('拒否しました');
  expect(body()).toContain('空席 5席');
  expect(body()).toContain('この予定の運転手は変更できません。');
});
