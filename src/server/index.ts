import { reportExport } from './routes/report-export';
import { readNotifications } from './routes/notifications';
import { scanDeadlineNotifications } from './services/deadline-notifications';
import { auditLunchImagePage } from './services/lunch-image-audit';
import { pruneExpiredRows } from './services/retention';
import { readOperation } from './routes/operation-receipt';
import { Hono } from 'hono';
import { routePath } from 'hono/route';
import { reportInternalError, runScheduledTask } from './security/diagnostics';
import { type AppEnv, type Ctx, success, failure } from './security/http';
import { authenticate, cookieValue, tokenFrom } from './security/session';
import {
  answerForWire,
  answerPatch,
  confirmedAnswer,
  patchStructure,
} from '../shared/schemas';
import { validMonth } from '../shared/jst';
import { notificationCron } from '../shared/notifications';
import {
  getEvent,
  getMonth,
  getMonthlyReport,
  getParticipants,
  getSummary,
} from './repositories/events';
import { saveAnswer } from './repositories/answers';

import { loginHandler, rateLimited, trustedClientIP } from './routes/login';
import {
  createAccountTeam,
  createTeamInvite,
  joinAccountTeam,
  loginPersonal,
  readAccountTeams,
  signupPersonal,
  switchAccountTeam,
} from './routes/personal-teams';
import {
  changeTeamMembership,
  readTeamMemberships,
} from './routes/team-memberships';
import { passwordChange } from './routes/password-change';
import { personalPasswordChange } from './routes/personal-password-change';
import {
  createEvent,
  deleteEvent,
  eventEditData,
} from './routes/event-management';
import { editEvent } from './routes/event-edit';
import {
  readEventDisplay,
  readEventPhoto,
  writeEventDuty,
  writeEventPhoto,
} from './routes/event-display';
import { editEventLunchMenus } from './routes/event-lunch-edit';
import {
  readEventLunchMenus,
  refreshEventLunchMenus,
} from './routes/event-lunch-menus';
import {
  readLunchMenuImage,
  readLunchMenus,
  writeLunchMenu,
  writeLunchMenuImage,
} from './routes/lunch-menus';
import { bulkMembers } from './routes/member-bulk';
import {
  auditList,
  readSettings,
  writeSettings,
} from './routes/admin-settings';
import { listMembers, manageMembers } from './routes/member-management';

function internalError(error: unknown, c: Ctx) {
  const details = reportInternalError(error, {
    source: 'http',
    route: routePath(c) || '*',
  });
  return failure(c, 'INTERNAL_ERROR', details);
}

function createApp({
  now = Date.now,
  ip = trustedClientIP,
}: { now?: () => number; ip?: (request: Request) => string | null } = {}) {
  const app = new Hono<AppEnv>();
  const events = new Hono<AppEnv>();
  const respond = <T>(c: Ctx, data: T | null) =>
    data === null ? failure(c, 'NOT_FOUND') : success(c, data);
  app.onError(internalError);
  app.use('*', async (c, next) => {
    try {
      await next();
    } catch (error) {
      return internalError(error, c);
    }
  });
  app.use('/api/*', async (c, next) => {
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Frame-Options', 'DENY');
    if (
      ['POST', 'PATCH', 'PUT', 'DELETE'].includes(c.req.method) &&
      c.req.header('Origin') !== new URL(c.req.url).origin
    )
      return failure(c, 'FORBIDDEN');
    if (!(c.req.path === '/api/health' && c.req.method === 'GET')) {
      const key = ip(c.req.raw);
      const limiter = c.env.API_RATE_LIMITER;
      if (!key || !limiter) throw new Error('Rate limit unavailable');
      const decision = await limiter.limit({ key });
      if (decision.success === false) return rateLimited(c, 60);
      if (decision.success !== true) throw new Error('Rate limit unavailable');
    }
    await next();
  });
  app.get('/api/health', (c) => success(c, { status: 'ok' }));
  app.post('/api/auth/login', loginHandler(now, ip));
  app.post('/api/auth/personal/signup', signupPersonal(now, ip));
  app.post('/api/auth/personal/login', loginPersonal(now, ip));
  app.all('/sw.js', (c) => pwaAsset(c, 'script'));
  app.all('/manifest.webmanifest', (c) => pwaAsset(c, 'manifest'));
  app.notFound(async (c) => {
    if (
      c.req.path === '/api' ||
      c.req.path.startsWith('/api/') ||
      !c.env.ASSETS
    )
      return failure(c, 'NOT_FOUND');
    const asset = await c.env.ASSETS.fetch(c.req.raw);
    const response = new Response(asset.body, asset);
    response.headers.set('X-Content-Type-Options', 'nosniff');
    if (response.headers.get('Content-Type')?.startsWith('text/html')) {
      response.headers.set('Cache-Control', 'private, no-store');
      response.headers.set('X-Frame-Options', 'DENY');
      response.headers.set('Referrer-Policy', 'no-referrer');
      response.headers.set(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; worker-src 'self'; manifest-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      );
    }
    return response;
  });
  const protect = async (c: Ctx, next: () => Promise<void>) => {
    const token = tokenFrom(c.req.raw);
    if (!token) return failure(c, 'UNAUTHORIZED');
    const read = c.req.method === 'GET' || c.req.method === 'HEAD';
    const principal = await authenticate(c.env.DB, token, now(), read);
    if (!principal) return failure(c, 'UNAUTHORIZED');
    const context = c.req.header('X-Team-Context');
    if (
      c.req.path !== '/api/me' &&
      c.req.path !== '/api/auth/logout' &&
      context !== principal.teamId &&
      (context !== undefined || (principal.accountId && !read))
    )
      return failure(c, 'VERSION_CONFLICT');
    c.set('principal', principal);
    if (read && !principal.accountId)
      c.header('Set-Cookie', cookieValue(token));
    await next();
  };
  events.use('*', protect);
  events.post('/', createEvent(now));
  events.delete('/:id', deleteEvent(now));
  events.patch('/:id', editEvent(now));
  events.get('/:id/lunch-menus', readEventLunchMenus(now));
  events.patch('/:id/lunch-menus', editEventLunchMenus(now));
  events.post('/:id/lunch-menus/refresh', refreshEventLunchMenus(now));
  events.get('/:id/lunch-menus/:number/image', readLunchMenuImage);
  events.get('/:id/display', readEventDisplay(now));
  events.patch('/:id/display/duty', writeEventDuty(now));
  events.get('/:id/display/photos/:slot', readEventPhoto);
  events.put('/:id/display/photos/:slot', writeEventPhoto(now, 'put'));
  events.delete('/:id/display/photos/:slot', writeEventPhoto(now, 'delete'));
  app.put('/api/account/password', protect, personalPasswordChange(now));
  app.get('/api/account/teams', protect, readAccountTeams);
  app.post('/api/account/teams', protect, createAccountTeam(now, ip));
  app.post('/api/account/teams/join', protect, joinAccountTeam(now));
  app.post('/api/account/teams/switch', protect, switchAccountTeam(now));
  app.post('/api/admin/team-invites', protect, createTeamInvite(now));
  app.get('/api/admin/team-memberships', protect, readTeamMemberships);
  app.patch(
    '/api/admin/team-memberships/:accountId',
    protect,
    changeTeamMembership(now, ip, 'patch'),
  );
  app.delete(
    '/api/admin/team-memberships/:accountId',
    protect,
    changeTeamMembership(now, ip, 'delete'),
  );
  app.get('/api/members', protect, listMembers);
  app.get('/api/notifications', protect, readNotifications(now));
  app.get('/api/lunch-menus', protect, readLunchMenus);
  app.patch('/api/lunch-menus/:number', protect, writeLunchMenu(now));
  app.get('/api/lunch-menus/:number/image', protect, readLunchMenuImage);
  app.put(
    '/api/lunch-menus/:number/image',
    protect,
    writeLunchMenuImage(now, 'put'),
  );
  app.delete(
    '/api/lunch-menus/:number/image',
    protect,
    writeLunchMenuImage(now, 'delete'),
  );
  app.get('/api/admin/events/:id', protect, eventEditData);
  app.post('/api/members', protect, manageMembers(now, 'create'));
  app.post('/api/members/import', protect, manageMembers(now, 'import'));
  app.post('/api/members/advance-grades', protect, bulkMembers(now, 'advance'));
  app.post(
    '/api/members/:id/future-events',
    protect,
    bulkMembers(now, 'future'),
  );
  app.patch('/api/members/:id', protect, manageMembers(now, 'edit'));
  app.get('/api/admin/settings', protect, readSettings);
  app.patch('/api/admin/settings', protect, writeSettings(now));
  app.get('/api/admin/audit-logs', protect, auditList);
  app.get('/api/admin/operations/:key', protect, readOperation);
  app.put('/api/admin/logins/:role/password', protect, passwordChange(now));
  app.get('/api/reports/export', protect, reportExport(now, 'report'));
  app.get('/api/reports/monthly', protect, async (c) => {
    const months = c.req.queries('month');
    if (months?.length !== 1 || !validMonth(months[0]))
      return failure(c, 'INVALID_REQUEST');
    const { teamId, role } = c.get('principal');
    return success(
      c,
      await getMonthlyReport(c.env.DB, teamId, months[0], now(), role),
    );
  });
  app.get('/api/me', protect, (c) => {
    const { teamId, role, accountId } = c.get('principal');
    return success(
      c,
      accountId
        ? { teamId, role, personal: true, accountId }
        : { teamId, role },
    );
  });
  app.post('/api/auth/logout', protect, async (c) => {
    await c.env.DB.prepare('DELETE FROM sessions WHERE id_hash=?')
      .bind(c.get('principal').idHash)
      .run();
    c.header('Set-Cookie', cookieValue('', 0));
    return success(c, { loggedOut: true });
  });
  events.get('/', async (c) => {
    const months = c.req.queries('month');
    if (months?.length !== 1 || !validMonth(months[0]))
      return failure(c, 'INVALID_REQUEST');
    return success(
      c,
      await getMonth(c.env.DB, c.get('principal').teamId, months[0], now()),
    );
  });
  events.get('/:id', async (c) =>
    respond(
      c,
      await getEvent(
        c.env.DB,
        c.get('principal').teamId,
        c.req.param('id'),
        now(),
      ),
    ),
  );
  events.get('/:id/participants', async (c) => {
    const data = await getParticipants(
      c.env.DB,
      c.get('principal').teamId,
      c.req.param('id'),
      now(),
      c.get('principal').role,
    );
    return respond(
      c,
      data && {
        ...data,
        participants: data.participants.map(answerForWire),
      },
    );
  });
  events.get('/:id/export', reportExport(now, 'event'));
  events.get('/:id/summary', async (c) =>
    respond(
      c,
      await getSummary(c.env.DB, c.get('principal').teamId, c.req.param('id')),
    ),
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
    const outcome = await saveAnswer(
      c.env.DB,
      c.get('principal'),
      id,
      memberId,
      parsed.data,
      now,
    );
    if (outcome.saved) {
      const token = tokenFrom(c.req.raw);
      if (token && !c.get('principal').accountId)
        c.header('Set-Cookie', cookieValue(token));
      return success(c, answerForWire(confirmedAnswer.parse(outcome.saved)));
    }
    return failure(
      c,
      outcome.code,
      outcome.latest
        ? answerForWire(confirmedAnswer.parse(outcome.latest))
        : null,
    );
  });
  app.route('/api/events', events);
  return app;
}

async function pwaAsset(c: Ctx, type: 'script' | 'manifest') {
  const assets = c.env.ASSETS;
  if (!assets || (c.req.method !== 'GET' && c.req.method !== 'HEAD'))
    return failure(c, 'NOT_FOUND');

  const request = new Request(c.req.raw);
  request.headers.delete('If-None-Match');
  request.headers.delete('If-Modified-Since');
  const asset = await assets.fetch(request);
  const mime = asset.headers
    .get('Content-Type')
    ?.split(';', 1)[0]
    .trim()
    .toLowerCase();
  const allowed =
    type === 'script'
      ? mime === 'text/javascript' || mime === 'application/javascript'
      : mime === 'application/manifest+json' || mime === 'application/json';
  if (asset.status !== 200 || asset.redirected || !allowed)
    return failure(c, 'NOT_FOUND');

  const headers = new Headers(asset.headers);
  headers.set('Cache-Control', 'no-cache');
  headers.set('X-Content-Type-Options', 'nosniff');
  if (type === 'manifest')
    headers.set('Content-Type', 'application/manifest+json');
  return new Response(asset.body, { headers });
}
export { createApp };
export default {
  fetch: createApp().fetch,
  async scheduled(controller, env) {
    if (controller.cron !== notificationCron) return;
    const outcomes = await Promise.allSettled([
      runScheduledTask('deadline-notifications', () =>
        scanDeadlineNotifications(env.DB, controller.scheduledTime),
      ),
      runScheduledTask('d1-retention', () =>
        pruneExpiredRows(env.DB, controller.scheduledTime),
      ),
      runScheduledTask('lunch-image-audit', async () => {
        if (!env.LUNCH_IMAGES) return;
        const report = await auditLunchImagePage(
          env.DB,
          env.LUNCH_IMAGES,
          controller.scheduledTime,
          env.LUNCH_IMAGE_GC_VERIFIED_RECOVERY_DAYS,
        );
        if (report) console.info({ code: 'LUNCH_IMAGE_AUDIT', ...report });
      }),
    ]);
    const failed = outcomes.find((task) => task.status === 'rejected');
    if (failed) throw failed.reason;
  },
} satisfies ExportedHandler<AppEnv['Bindings']>;
