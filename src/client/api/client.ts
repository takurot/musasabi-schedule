import { z } from 'zod';
import { activeTeamId } from '../hooks/device-settings';
import {
  type createEventInput,
  managedEventInput,
  type recurrenceScope,
} from '../../shared/event-input';
import {
  eventDisplay,
  eventDuty,
  eventPhoto,
} from '../../shared/event-display';
import { csvIntentHeader } from '../../shared/csv-export';
import { auditPage } from '../../shared/audit-list';
import {
  eventLunchMenuList,
  type EventLunchMenuEdit,
} from '../../shared/lunch-menu';
import { memberRecord } from '../../shared/member-input';
import { compareMemberDisplay } from '../../shared/member-order';
import {
  confirmedAnswerFromWire,
  eventDetail,
  failedEnvelope,
  monthlyEvents,
  monthlyReport,
  participantListFromWire,
  successEnvelope,
  summary,
} from '../../shared/schemas';
import type { AnswerPatch, ErrorCode } from '../../shared/schemas';

export class Rejected extends Error {
  constructor(
    public code: ErrorCode,
    public details: unknown,
    message: string,
  ) {
    super(message);
  }
}
let sessionGeneration = 0;
export const currentSessionGeneration = () => sessionGeneration;
export const advanceSessionGeneration = () => {
  ++sessionGeneration;
};
export const requestTimeoutMs = 8000;
async function request<T extends z.ZodType>(
  path: string,
  schema: T,
  options?: {
    method: string;
    body?: unknown;
    file?: File;
    ifMatch?: string;
    operationId?: string;
    changesSession?: boolean;
  },
  team = activeTeamId(),
): Promise<z.infer<T>> {
  const generation = sessionGeneration;
  const headers: Record<string, string> = {};
  if (team) headers['X-Team-Context'] = team;
  const requestBody =
    options?.file ??
    (options?.body === undefined ? undefined : JSON.stringify(options.body));
  if (requestBody !== undefined)
    headers['Content-Type'] = options?.file?.type ?? 'application/json';
  if (options?.ifMatch) headers['If-Match'] = options.ifMatch;
  if (options?.operationId) headers['X-Operation-Id'] = options.operationId;
  const response = await fetch(`/api${path}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(requestTimeoutMs),
    headers,
    ...(options
      ? {
          method: options.method,
          ...(requestBody === undefined ? {} : { body: requestBody }),
        }
      : {}),
  });
  const body: unknown = await response.json().catch(() => undefined);
  const sessionBound =
    path !== '/me' && !path.startsWith('/auth/') && !options?.changesSession;
  if (response.ok) {
    if (generation !== sessionGeneration && sessionBound)
      throw new Error('ログイン状態が変わりました');
    const result = successEnvelope(schema).safeParse(body);
    if (result.success) return (result.data as { data: z.infer<T> }).data;
  }
  const failure = failedEnvelope.safeParse(body);
  const error =
    response.status >= 400 && response.status < 500 && failure.success
      ? failure.data.error
      : undefined;
  const unusable401 = response.status === 401 && !error;
  if (
    (unusable401 || error?.code === 'UNAUTHORIZED') &&
    generation === sessionGeneration &&
    sessionBound
  )
    window.dispatchEvent(new Event('musasabi:unauthorized'));
  if (unusable401)
    throw new Rejected('UNAUTHORIZED', undefined, 'ログインしてください');
  if (error) throw new Rejected(error.code, error.details, error.message);
  throw new Error('応答を確認できませんでした');
}
export async function downloadCsv(path: string) {
  const generation = sessionGeneration;
  const headers = new Headers({ [csvIntentHeader]: '1' });
  const team = activeTeamId();
  if (team) headers.set('X-Team-Context', team);
  const response = await fetch(`/api${path}`, {
    cache: 'no-store',
    mode: 'same-origin',
    redirect: 'error',
    signal: AbortSignal.timeout(requestTimeoutMs),
    headers,
  });
  if (response.status === 401 && generation === sessionGeneration) {
    window.dispatchEvent(new Event('musasabi:unauthorized'));
  }
  const filename = response.headers
    .get('Content-Disposition')
    ?.match(/^attachment; filename="([A-Za-z0-9-]+\.csv)"$/)?.[1];
  const mediaType = response.headers.get('Content-Type')?.split(';')[0];
  if (!response.ok || mediaType !== 'text/csv' || !filename) {
    throw new Error('CSVをダウンロードできませんでした');
  }
  const csv = await response.blob();
  if (generation !== sessionGeneration) {
    throw new Error('ログイン状態が変わりました');
  }
  const url = URL.createObjectURL(csv);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
async function tracked<T extends z.ZodType>(
  path: string,
  schema: T,
  options: { method: string; body: unknown },
) {
  const generation = sessionGeneration;
  const operationId = crypto.randomUUID();
  try {
    return await request(path, schema, { ...options, operationId });
  } catch (error) {
    if (error instanceof Rejected || generation !== sessionGeneration)
      throw error;
    try {
      return await request(`/admin/operations/${operationId}`, schema);
    } catch {
      if (generation !== sessionGeneration) throw error;
      throw new Error(
        '操作結果を確認できません。再送せず、一覧を再取得してください。',
      );
    }
  }
}
const memberPage = z.object({
  members: z.array(memberRecord),
  nextCursor: z.string().nullish(),
});
async function readMembers(status?: 'active') {
  const team = activeTeamId() ?? '';
  const generation = sessionGeneration;
  const query = new URLSearchParams();
  if (status) query.set('status', status);
  const members: z.infer<typeof memberRecord>[] = [];
  for (;;) {
    const search = query.toString();
    const page = await request(
      search ? `/members?${search}` : '/members',
      memberPage,
      undefined,
      team,
    );
    if (generation !== sessionGeneration || team !== (activeTeamId() ?? ''))
      throw new Error('ログイン状態が変わりました');
    members.push(...page.members);
    if (!page.nextCursor) break;
    if (page.nextCursor === query.get('cursor'))
      throw new Error('選手一覧を取得できませんでした');
    query.set('cursor', page.nextCursor);
  }
  return { members: members.sort(compareMemberDisplay) };
}
const eventPath = (id: string) => `/events/${encodeURIComponent(id)}`;
const session = z.object({
  teamId: z.string(),
  role: z.enum(['admin', 'general']),
  personal: z.literal(true).optional(),
});
const accountTeam = z.object({
  teamId: z.string(),
  teamName: z.string(),
  role: z.enum(['admin', 'general']),
});
const membershipRole = z.enum(['admin', 'general']);
const teamMembership = z.object({
  accountId: z.string(),
  loginName: z.string(),
  role: membershipRole,
  revision: z.string(),
  isOwner: z.boolean(),
});
type MembershipExpectation = {
  expectedRole: z.infer<typeof membershipRole>;
  revision: string;
};
const membershipPath = (accountId: string) =>
  `/admin/team-memberships/${encodeURIComponent(accountId)}`;
export type Session = z.infer<typeof session>;
export const api = {
  me: () => request('/me', session),
  personalSignup: (
    loginName: string,
    password: string,
    onboarding: { teamName: string } | { inviteCode: string },
  ) =>
    request('/auth/personal/signup', session, {
      method: 'POST',
      body: { loginName, password, ...onboarding },
    }),
  accountTeams: () =>
    request(
      '/account/teams',
      z.object({
        teams: z.array(accountTeam),
        accountId: z.string().optional(),
      }),
    ),
  createTeam: (teamName: string) =>
    request('/account/teams', session, { method: 'POST', body: { teamName } }),
  joinTeam: (inviteCode: string) =>
    request('/account/teams/join', session, {
      method: 'POST',
      body: { inviteCode },
    }),
  switchTeam: (teamId: string) =>
    request('/account/teams/switch', session, {
      method: 'POST',
      body: { teamId },
    }),
  inviteToTeam: (teamId: string) =>
    request(
      '/admin/team-invites',
      z.object({ code: z.string(), expiresAt: z.string() }),
      { method: 'POST', body: {} },
      teamId,
    ),
  teamMemberships: (teamId: string) =>
    request(
      '/admin/team-memberships',
      z.object({
        members: z.array(teamMembership),
        ownerStatus: z.enum(['owner', 'managed', 'unset']),
      }),
      undefined,
      teamId,
    ),
  changeMembershipRole: (
    teamId: string,
    accountId: string,
    action: 'promote' | 'demote',
    expectation: MembershipExpectation,
  ) =>
    request(
      membershipPath(accountId),
      z.object({ role: z.literal(action === 'promote' ? 'admin' : 'general') }),
      { method: 'PATCH', body: { action, ...expectation } },
      teamId,
    ),
  transferTeamOwnership: (
    teamId: string,
    accountId: string,
    expectation: MembershipExpectation,
    password: string,
  ) =>
    request(
      membershipPath(accountId),
      z.object({ transferred: z.literal(true) }),
      {
        method: 'PATCH',
        body: { action: 'transfer', ...expectation, password },
      },
      teamId,
    ),
  removeMembership: (
    teamId: string,
    accountId: string,
    expectation: MembershipExpectation,
  ) =>
    request(
      membershipPath(accountId),
      z.object({ removed: z.literal(true) }),
      { method: 'DELETE', body: expectation },
      teamId,
    ),
  eventDisplay: (id: string) =>
    request(`${eventPath(id)}/display`, eventDisplay),
  writeEventDuty: (
    id: string,
    surname: string | null,
    baseline: string | null,
  ) =>
    request(`${eventPath(id)}/display/duty`, eventDuty, {
      method: 'PATCH',
      body: { surname, baseline },
    }),
  writeEventPhoto: (
    id: string,
    slot: 1 | 2,
    revision: string | null,
    file: File | null,
  ) =>
    request(`${eventPath(id)}/display/photos/${slot}`, eventPhoto, {
      method: file ? 'PUT' : 'DELETE',
      ...(file ? { file } : {}),
      ifMatch: `"${revision ?? 'empty'}"`,
    }),
  eventLunchMenus: (id: string) =>
    request(`${eventPath(id)}/lunch-menus`, eventLunchMenuList),
  writeEventLunchMenus: (id: string, value: EventLunchMenuEdit) =>
    tracked(`${eventPath(id)}/lunch-menus`, z.object({ id: z.string() }), {
      method: 'PATCH',
      body: value,
    }),
  teamSettings: () =>
    request(
      '/admin/settings',
      z.object({ memberNameDisplay: z.enum(['full_name', 'last_name']) }),
    ),
  writeTeamSettings: (memberNameDisplay: 'full_name' | 'last_name') =>
    request(
      '/admin/settings',
      z.object({ memberNameDisplay: z.enum(['full_name', 'last_name']) }),
      { method: 'PATCH', body: { memberNameDisplay } },
    ),
  audit: () =>
    request(
      '/admin/audit-logs',
      z.object({
        entries: z.array(
          z.object({
            id: z.string(),
            operatorName: z.string().nullable(),
            action: z.string(),
            entityType: z.string(),
            createdAt: z.string(),
          }),
        ),
      }),
    ),
  auditPage: (query: string) =>
    request(`/admin/audit-logs?${query}`, auditPage),
  managedEvent: (id: string) =>
    request(
      `/admin/events/${encodeURIComponent(id)}?includeRecurrence=1`,
      managedEventInput,
    ),
  writeEvent: (
    value: z.input<typeof createEventInput> & {
      confirmation?: string;
      recurrenceScope?: z.infer<typeof recurrenceScope>;
      editBaseline?: string;
      deadlinePreview?: [string, string][];
    },
    id?: string,
  ) =>
    tracked(id ? eventPath(id) : '/events', z.object({ id: z.string() }), {
      method: id ? 'PATCH' : 'POST',
      body: value,
    }),
  removeEvent: (id: string) =>
    request(eventPath(id), z.object({ id: z.string() }), { method: 'DELETE' }),
  members: () => readMembers(),
  activeMembers: () => readMembers('active'),
  writeMember: (value: unknown, id?: string) =>
    tracked(
      id ? `/members/${encodeURIComponent(id)}` : '/members',
      z.object({ id: z.string() }),
      { method: id ? 'PATCH' : 'POST', body: value },
    ),
  previewMembers: (csv: string) =>
    request(
      '/members/import',
      z.object({
        members: z.array(
          z.object({
            lastName: z.string(),
            firstName: z.string(),
            grade: z.number(),
          }),
        ),
      }),
      { method: 'POST', body: { csv, preview: true } },
    ),
  importMembers: (csv: string) =>
    tracked('/members/import', z.object({ count: z.number() }), {
      method: 'POST',
      body: { csv, preview: false },
    }),
  previewBulk: (path: string) =>
    request(
      path,
      z.object({
        confirmation: z.string(),
        count: z.number(),
        changes: z
          .array(
            z.object({
              memberId: z.string(),
              from: z.number(),
              to: z.number(),
            }),
          )
          .optional(),
      }),
      { method: 'POST', body: { preview: true } },
    ),
  runBulk: (path: string, confirmation: string) =>
    tracked(path, z.object({ count: z.number() }), {
      method: 'POST',
      body: { preview: false, confirmation },
    }),
  changePersonalPassword: (
    accountId: string,
    currentPassword: string,
    newPassword: string,
  ) =>
    request('/account/password', z.object({ changed: z.literal(true) }), {
      method: 'PUT',
      body: { currentPassword, newPassword },
      ifMatch: `"${accountId}"`,
      changesSession: true,
    }),
  changePassword: (
    role: Session['role'],
    currentPassword: string,
    newPassword: string,
  ) =>
    request(
      `/admin/logins/${role}/password`,
      z.object({ changed: z.literal(true) }),
      { method: 'PUT', body: { currentPassword, newPassword } },
    ),
  login: (loginName: string, password: string) =>
    request('/auth/login', session, {
      method: 'POST',
      body: { loginName, password },
    }),
  logout: () =>
    request('/auth/logout', z.object({ loggedOut: z.literal(true) }), {
      method: 'POST',
    }),
  month: (month: string) =>
    request(`/events?month=${encodeURIComponent(month)}`, monthlyEvents),
  monthlyReport: (month: string) =>
    request(
      `/reports/monthly?month=${encodeURIComponent(month)}`,
      monthlyReport,
    ),
  event: (id: string) => request(eventPath(id), eventDetail),
  participants: (id: string) =>
    request(`${eventPath(id)}/participants`, participantListFromWire),
  summary: (id: string) => request(`${eventPath(id)}/summary`, summary),
  save: (id: string, memberId: string, patch: AnswerPatch) =>
    request(
      `${eventPath(id)}/participants/${encodeURIComponent(memberId)}`,
      confirmedAnswerFromWire,
      { method: 'PATCH', body: patch },
    ),
};
