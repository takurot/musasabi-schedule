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

const memberPage = (
  id: string,
  displayOrder: number,
  nextCursor: string | null,
) =>
  Response.json({
    success: true,
    data: {
      members: [
        {
          id,
          lastName: '架空',
          firstName: '選手',
          grade: 1,
          status: 'active',
          displayOrder,
        },
      ],
      nextCursor,
    },
    error: null,
  });

it('reads all roster pages and orders the combined result for display', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(memberPage('a', 2, 'a'))
    .mockResolvedValueOnce(memberPage('b', 1, null));
  vi.stubGlobal('fetch', fetchMock);
  expect((await api.members()).members.map(({ id }) => id)).toEqual(['b', 'a']);
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
    '/api/members',
    '/api/members?cursor=a',
  ]);
});

it('stops the roster read if the server repeats a cursor', async () => {
  const fetchMock = vi
    .fn()
    .mockImplementation(async () => memberPage('a', 1, 'a'));
  vi.stubGlobal('fetch', fetchMock);
  await expect(api.members()).rejects.toThrow('選手一覧を取得できませんでした');
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('discards the paged roster if the session changes during a read', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(memberPage('a', 1, 'a'))
    .mockImplementationOnce(async () => {
      advanceSessionGeneration();
      return memberPage('b', 2, 'b');
    });
  vi.stubGlobal('fetch', fetchMock);
  await expect(api.members()).rejects.toThrow('ログイン状態が変わりました');
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
