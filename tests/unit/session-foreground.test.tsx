// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { App } from '../../src/client/App';
import { useSession } from '../../src/client/hooks/use-session';

const team = { teamId: 'fixture-team', role: 'admin' };
const ok = (data: unknown) =>
  Response.json({ success: true, data, error: null });
const unauthorized = () => new Response(null, { status: 401 });

async function withEditor(
  me: () => Promise<Response>,
  verify: (editor: {
    draft: HTMLInputElement;
    host: HTMLElement;
    foreground: () => Promise<void>;
    announcePasswordChange: (accountId: string) => Promise<void>;
  }) => Promise<void>,
) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('CSS', { escape: (value: string) => value });
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  let receive: ((event: MessageEvent) => void) | undefined;
  class FixtureChannel {
    set onmessage(listener: (event: MessageEvent) => void) {
      receive = listener;
    }
    close() {}
  }
  vi.stubGlobal('BroadcastChannel', FixtureChannel);
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/api/me') return me();
    if (path === '/api/account/teams')
      return ok({ teams: [{ ...team, teamName: '架空チーム' }] });
    throw new Error(`Unexpected request: ${path}`);
  });
  const restoreVisibility = vi
    .spyOn(document, 'visibilityState', 'get')
    .mockReturnValue('visible');
  const initialUrl = location.href;
  history.replaceState(null, '', '/admin/events/new');
  const host = document.body.appendChild(document.createElement('section'));
  const root = createRoot(host);
  const foreground = () =>
    act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

  try {
    await act(async () => root.render(<App />));
    const draft = host.querySelector('form input');
    if (!(draft instanceof HTMLInputElement))
      throw new Error('予定名の入力欄が見つかりません');
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(draft, '架空の未保存予定');
      draft.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const announcePasswordChange = (accountId: string) =>
      act(async () => {
        receive?.(
          new MessageEvent('message', {
            data: { passwordAccountId: accountId },
          }),
        );
      });
    await verify({ draft, host, foreground, announcePasswordChange });
  } finally {
    await act(async () => root.unmount());
    host.remove();
    history.replaceState(null, '', initialUrl);
    restoreVisibility.mockRestore();
    vi.unstubAllGlobals();
  }
}

it('keeps the editor and draft through foreground revalidation until the session is rejected', async () => {
  let fail!: (reason: Error) => void;
  const pending = new Promise<Response>((_, reject) => {
    fail = reject;
  });
  const me = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(ok(team))
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(unauthorized());

  await withEditor(me, async ({ draft, host, foreground }) => {
    await foreground();
    expect(me).toHaveBeenCalledTimes(2);
    expect(draft.closest('[hidden], [inert]')).toBeNull();
    await act(async () => fail(new TypeError('fixture offline')));
    expect(host.querySelector('form input')).toBe(draft);
    expect(draft.value).toBe('架空の未保存予定');

    await foreground();
    expect(me).toHaveBeenCalledTimes(3);
    expect(draft.isConnected).toBe(false);
    expect(host.querySelector('h1')?.textContent).toBe('ログイン');
  });
});

it('deduplicates foreground checks so a later transient response cannot mask a 401', async () => {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const me = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(ok(team))
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(new Response(null, { status: 503 }));

  await withEditor(me, async ({ draft, host, foreground }) => {
    await foreground();
    await foreground();
    await act(async () => finish(unauthorized()));
    expect(draft.isConnected).toBe(false);
    expect(host.querySelector('h1')?.textContent).toBe('ログイン');
    expect(me).toHaveBeenCalledTimes(2);
  });
});

it('discards a revoked account on a failed peer check and ignores notices for another account', async () => {
  const me = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(
      ok({ ...team, personal: true, accountId: 'fixture-account' }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  await withEditor(me, async ({ draft, host, announcePasswordChange }) => {
    await announcePasswordChange('other-account');
    expect(me).toHaveBeenCalledTimes(1);
    expect(draft.isConnected).toBe(true);

    await announcePasswordChange('fixture-account');
    expect(me).toHaveBeenCalledTimes(2);
    expect(draft.isConnected).toBe(false);
    expect(host.querySelector('h1')?.textContent).toBe(
      'ログイン状態を確認できません',
    );
  });
});

it('keeps a replacement account visible when an earlier password change reaches the browser', async () => {
  const first = { ...team, personal: true, accountId: 'fixture-account-a' };
  const replacement = {
    ...team,
    personal: true,
    accountId: 'fixture-account-b',
  };
  let finishChange!: (response: Response) => void;
  const change = new Promise<Response>((resolve) => {
    finishChange = resolve;
  });
  let finishRecheck!: (response: Response) => void;
  const recheck = new Promise<Response>((resolve) => {
    finishRecheck = resolve;
  });
  const me = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(ok(first))
    .mockResolvedValueOnce(ok(replacement))
    .mockReturnValueOnce(recheck);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('BroadcastChannel', undefined);
  vi.stubGlobal('fetch', (path: string) =>
    path === '/api/me' ? me() : change,
  );
  const visibility = vi
    .spyOn(document, 'visibilityState', 'get')
    .mockReturnValue('visible');
  const host = document.body.appendChild(document.createElement('section'));
  const root = createRoot(host);
  let result: Promise<boolean> | undefined;
  function Probe() {
    const session = useSession();
    return (
      <>
        <output>{session.session?.accountId}</output>
        <button
          onClick={() => {
            result = session.changePassword(
              first.accountId,
              'fixture current password',
              'fixture replacement password',
            );
          }}
        >
          変更
        </button>
      </>
    );
  }
  try {
    await act(async () => root.render(<Probe />));
    await act(async () => host.querySelector('button')?.click());
    await act(async () =>
      document.dispatchEvent(new Event('visibilitychange')),
    );
    expect(host.querySelector('output')?.textContent).toBe(
      replacement.accountId,
    );
    await act(async () => finishChange(ok({ changed: true })));
    expect(host.querySelector('output')?.textContent).toBe(
      replacement.accountId,
    );
    await act(async () => finishRecheck(ok(replacement)));
    expect(await result).toBe(false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    visibility.mockRestore();
    vi.unstubAllGlobals();
  }
});
