import { Hono } from 'hono';
import type { Context } from 'hono';
import {
  answerPatch,
  confirmedAnswer,
  patchStructure,
} from '../shared/schemas';
import type { ErrorCode } from '../shared/schemas';
import { validMonth } from '../shared/jst';
import {
  getEvent,
  getMonth,
  getParticipants,
  getSummary,
} from './repositories/events';
import { currentAnswer, saveAnswer } from './repositories/answers';
import { mergeAnswer } from './services/answer';

type AppEnv = {
  Bindings: { DB: D1Database; TEAM_ID: string };
  Variables: { team: string };
};
type Ctx = Context<AppEnv>;
const app = new Hono<AppEnv>();
const events = new Hono<AppEnv>();
const errors = {
  INVALID_REQUEST: [400, 'リクエストの形式が不正です'],
  FORBIDDEN: [403, '操作を許可できません'],
  DEADLINE_EXCEEDED: [403, '回答期限を過ぎています'],
  EVENT_CLOSED: [403, '予定は終了しています'],
  NOT_FOUND: [404, '対象が見つかりません'],
  VERSION_CONFLICT: [409, '他のユーザーが先に更新しました'],
  VALIDATION_ERROR: [422, '回答内容を確認してください'],
  INTERNAL_ERROR: [500, '処理できませんでした'],
} as const satisfies Record<ErrorCode, readonly [number, string]>;
function failure(c: Ctx, code: ErrorCode, details: unknown = null) {
  const [status, message] = errors[code];
  c.header('Cache-Control', 'no-store');
  return c.json(
    { success: false, data: null, error: { code, message, details } },
    status,
  );
}
function success<T>(c: Ctx, data: T) {
  c.header('Cache-Control', 'no-store');
  return c.json({ success: true, data, error: null });
}
const respond = <T>(c: Ctx, data: T | null) =>
  data === null ? failure(c, 'NOT_FOUND') : success(c, data);
app.get('/api/health', (c) => success(c, { status: 'ok' }));
app.notFound((c) => failure(c, 'NOT_FOUND'));
app.onError((_error, c) => {
  console.error({
    code: 'INTERNAL_ERROR',
    route: c.req.routePath,
    correlationId: crypto.randomUUID(),
  });
  return failure(c, 'INTERNAL_ERROR');
});
events.use('*', async (c, next) => {
  // Reject untrusted write origins before parsing input or touching the tenant DB.
  if (
    c.req.method === 'PATCH' &&
    c.req.header('Origin') !== new URL(c.req.url).origin
  )
    return failure(c, 'FORBIDDEN');
  const team = c.env.TEAM_ID;
  if (
    typeof team !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(team)
  )
    throw new Error('Invalid team configuration');
  const exists = await c.env.DB.prepare('SELECT id FROM teams WHERE id=?')
    .bind(team)
    .first('id');
  if (!exists) throw new Error('Invalid team configuration');
  c.set('team', team);
  await next();
});
events.get('/', async (c) => {
  const months = c.req.queries('month');
  if (months?.length !== 1 || !validMonth(months[0]))
    return failure(c, 'INVALID_REQUEST');
  return success(
    c,
    await getMonth(c.env.DB, c.get('team'), months[0], Date.now()),
  );
});
events.get('/:id', async (c) =>
  respond(
    c,
    await getEvent(c.env.DB, c.get('team'), c.req.param('id'), Date.now()),
  ),
);
events.get('/:id/participants', async (c) =>
  respond(
    c,
    await getParticipants(
      c.env.DB,
      c.get('team'),
      c.req.param('id'),
      Date.now(),
    ),
  ),
);
events.get('/:id/summary', async (c) =>
  respond(c, await getSummary(c.env.DB, c.get('team'), c.req.param('id'))),
);
events.patch('/:id/participants/:memberId', async (c) => {
  if (
    c.req.header('Content-Type')?.split(';')[0].trim().toLowerCase() !==
    'application/json'
  )
    return failure(c, 'INVALID_REQUEST');
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return failure(c, 'INVALID_REQUEST');
  }
  if (!patchStructure.safeParse(body).success)
    return failure(c, 'INVALID_REQUEST');
  const parsed = answerPatch.safeParse(body);
  if (!parsed.success) return failure(c, 'VALIDATION_ERROR');
  const { id, memberId } = c.req.param();
  const db = c.env.DB,
    team = c.get('team');
  const before = await currentAnswer(db, team, id, memberId);
  if (!before) return failure(c, 'NOT_FOUND');
  if (before.version !== parsed.data.version)
    return failure(c, 'VERSION_CONFLICT', confirmedAnswer.parse(before));
  const values = mergeAnswer(before, parsed.data, {
    carpoolEnabled: !!before.carpoolEnabled,
    lunchEnabled: !!before.lunchEnabled,
  });
  if (!values) return failure(c, 'VALIDATION_ERROR');
  const saved = await saveAnswer(
    db,
    team,
    id,
    memberId,
    before.version,
    values,
  );
  if (saved) return success(c, confirmedAnswer.parse(saved));
  const latest = await currentAnswer(db, team, id, memberId);
  if (!latest) return failure(c, 'NOT_FOUND');
  if (latest.version !== before.version)
    return failure(c, 'VERSION_CONFLICT', confirmedAnswer.parse(latest));
  throw new Error('CAS updated no rows without revision change');
});
app.route('/api/events', events);
export default app;
