// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { advanceSessionGeneration, api } from '../../src/client/api/client';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  [502, '<h1>Gateway unavailable</h1>'],
  [500, null],
  [204, null],
])(
  'reports unusable HTTP %s responses without exposing parser errors',
  async (status, body) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(body, { status })),
    );
    await expect(api.me()).rejects.toThrow('応答を確認できませんでした');
  },
);

it('invalidates only the active session for an empty 401', async () => {
  let respond!: (response: Response) => void;
  const fetchMock = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          respond = resolve;
        }),
    )
    .mockImplementation(() => new Response(null, { status: 401 }));
  vi.stubGlobal('fetch', fetchMock);
  const dispatch = vi.spyOn(window, 'dispatchEvent');

  const stale = api.accountTeams();
  advanceSessionGeneration();
  respond(new Response(null, { status: 401 }));
  await expect(stale).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  await expect(api.me()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  expect(dispatch).not.toHaveBeenCalled();
  await expect(api.accountTeams()).rejects.toMatchObject({
    code: 'UNAUTHORIZED',
  });
  expect(dispatch).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ type: 'musasabi:unauthorized' }),
  );
});

it('preserves invalid credentials from a structured login response', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      Response.json(
        {
          success: false,
          data: null,
          error: {
            code: 'INVALID_CREDENTIALS',
            message: 'ログイン名またはパスワードが違います',
            details: null,
          },
        },
        { status: 401 },
      ),
    ),
  );
  await expect(api.login('fixture', 'fixture')).rejects.toMatchObject({
    code: 'INVALID_CREDENTIALS',
    message: 'ログイン名またはパスワードが違います',
  });
});

it.each([false, true])(
  'preserves the original mutation error across a session change (lookup already started: %s)',
  async (lookupStarted) => {
    const original = new Error('test transport failure');
    let rejectWrite!: (error: Error) => void;
    let rejectLookup!: (error: Error) => void;
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((_, reject) => {
            rejectWrite = reject;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((_, reject) => {
            rejectLookup = reject;
          }),
      );
    vi.stubGlobal('fetch', fetchMock);
    const pending = api.importMembers('架空データ');
    if (lookupStarted) {
      rejectWrite(original);
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      advanceSessionGeneration();
      rejectLookup(new Error('test lookup failure'));
    } else {
      advanceSessionGeneration();
      rejectWrite(original);
    }
    await expect(pending).rejects.toBe(original);
    expect(fetchMock).toHaveBeenCalledTimes(lookupStarted ? 2 : 1);
  },
);
