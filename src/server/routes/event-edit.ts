import { operation, withOperation } from './operation-receipt';
import { z } from 'zod';
import { eligible, recurrenceEditBaseline, rowJSON } from './event-management';
import {
  eventDeadlineList,
  eventEditBaseline,
  eventInput,
  recurrenceScope,
  targets,
} from '../../shared/event-input';
import { auditedEvent, editRecurrence } from './recurrence-edit';
import { dayDifference, previewDeadlines } from '../../shared/recurrence';
import {
  initializeLunchSnapshots,
  lunchMenuEditOpen,
  saveEventLunchMenus,
} from './event-lunch-menus';
import { failure, success, type Ctx } from '../security/http';
import { currentSession, digest, sessionBindings } from '../security/session';
import { recordEventNotifications } from '../services/event-notifications';

const input = eventInput.safeExtend({
  recurrenceScope: recurrenceScope.optional(),
  editBaseline: eventEditBaseline.optional(),
  deadlinePreview: eventDeadlineList.optional(),
  recurrenceDeadlines: eventDeadlineList.optional(),
  confirmation: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});
const exclusionState = `(SELECT json_group_array(json_array(member_id,version,attendance)) FROM (SELECT p.member_id,p.version,p.attendance
  FROM event_participants p WHERE p.team_id=?1 AND p.event_id=?4 AND p.excluded_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM members m WHERE m.id=p.member_id AND ${eligible}) ORDER BY p.member_id))`;
const eventValues = (e: z.infer<typeof eventInput>) => [
  e.title,
  e.eventType,
  e.eventDate,
  e.meetingTime ?? null,
  e.startTime ?? null,
  e.endTime ?? null,
  e.location ?? null,
  e.mapUrl ?? null,
  e.opponent ?? null,
  e.description ?? null,
  e.responseDeadline ?? null,
  Number(e.carpoolEnabled),
  Number(e.lunchEnabled),
  e.status,
];

export const editEvent = (clock: () => number) => async (c: Ctx) => {
  const actor = c.get('principal'),
    id = c.req.param('id'),
    db = c.env.DB,
    team = actor.teamId;
  if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
  if (!id) return failure(c, 'NOT_FOUND');
  const visible = () =>
    db
      .prepare(
        `SELECT ${rowJSON} AS snapshot,e.updated_at AS updatedAt FROM events e WHERE e.team_id=? AND e.id=? AND e.deleted_at IS NULL`,
      )
      .bind(team, id)
      .first<{ snapshot: string; updatedAt: string }>();
  const loaded = await visible();
  if (!loaded) return failure(c, 'NOT_FOUND');
  const { snapshot: previous, updatedAt } = loaded;
  const body: object = await c.req.json().catch(() => null);
  const parsed = input.safeParse(body);
  if (!parsed.success) return failure(c, 'INVALID_REQUEST');
  const target = targets.safeParse(parsed.data);
  if (!target.success) return failure(c, 'VALIDATION_ERROR');
  const { targetType, targetFilter } = target.data;
  if (
    targetFilter &&
    new Set<string | number>(targetFilter).size !== targetFilter.length
  )
    return failure(c, 'VALIDATION_ERROR');
  const {
    confirmation,
    recurrenceScope,
    editBaseline,
    deadlinePreview,
    recurrenceDeadlines: _previewSource,
    ...changes
  } = parsed.data;
  void _previewSource;
  const bulk = recurrenceScope === 'following' || recurrenceScope === 'all';
  const menus = changes.eventLunchMenus;
  if (
    menus &&
    (bulk || !changes.lunchEnabled || changes.status !== 'scheduled')
  )
    return failure(c, 'VALIDATION_ERROR');
  const pending = await operation(
    c,
    bulk ? [parsed.data, Object.keys(body).sort()] : parsed.data,
  );
  if (pending.error) return pending.error;
  const { auditId, operationKey, fingerprint } = pending;
  return withOperation(c, operationKey, fingerprint, async () => {
    const previousEvent = JSON.parse(previous) as {
      targetType: string;
      targetFilter: (string | number)[] | null;
      eventDate: string;
      meetingTime: string | null;
      startTime: string | null;
      endTime: string | null;
      responseDeadline: string | null;
    };
    const sorted = (list: readonly (string | number)[] | null | undefined) =>
      JSON.stringify([...(list ?? [])].sort());
    const targetChanged =
      previousEvent.targetType !== targetType ||
      sorted(previousEvent.targetFilter) !== sorted(targetFilter);
    if (menus && !editBaseline) return failure(c, 'VALIDATION_ERROR');
    if (
      (bulk || menus) &&
      editBaseline !== (await recurrenceEditBaseline(previous, updatedAt))
    )
      return failure(c, editBaseline ? 'VERSION_CONFLICT' : 'VALIDATION_ERROR');
    if (bulk) {
      if (
        targetChanged &&
        (Object.hasOwn(body, 'targetType') ||
          Object.hasOwn(body, 'targetFilter'))
      )
        return failure(c, 'VALIDATION_ERROR');
      return editRecurrence(
        c,
        id,
        loaded,
        changes,
        body,
        recurrenceScope,
        {
          auditId,
          operationKey,
          fingerprint,
          operator: actor.loginName,
          deadlinePreview,
        },
        clock,
      );
    }
    const oldDeadline = previousEvent.responseDeadline;
    const delta = dayDifference(changes.eventDate, previousEvent.eventDate);
    const shifts =
      oldDeadline && delta
        ? previewDeadlines([[previousEvent.eventDate, oldDeadline]], delta)
        : [];
    if (shifts === null) return failure(c, 'VALIDATION_ERROR');
    if (
      deadlinePreview &&
      JSON.stringify(deadlinePreview) !== JSON.stringify(shifts)
    )
      return failure(c, 'VERSION_CONFLICT');
    const effectiveChanges = {
      ...changes,
      endTime: Object.hasOwn(body, 'endTime')
        ? changes.endTime
        : previousEvent.endTime,
      responseDeadline:
        !Object.hasOwn(body, 'responseDeadline') ||
        changes.responseDeadline === oldDeadline
          ? (shifts[0]?.[1] ?? oldDeadline)
          : changes.responseDeadline,
    };
    if (!eventInput.safeParse(effectiveChanges).success)
      return failure(c, 'VALIDATION_ERROR');
    const filter = targetFilter ? JSON.stringify(targetFilter) : null;
    const scope = [team, targetType, filter, id] as const;
    const snapshot = () =>
      !targetChanged
        ? Promise.resolve('[]')
        : db
            .prepare(`SELECT ${exclusionState} AS exclusions`)
            .bind(...scope)
            .first<string>('exclusions');
    const exclusions = await snapshot();
    const rescheduled = (
      ['eventDate', 'meetingTime', 'startTime', 'endTime'] as const
    ).some(
      (field) => (effectiveChanges[field] ?? null) !== previousEvent[field],
    );
    const action = rescheduled ? 'reschedule' : 'update';
    const confirmationFor = async (state: string, event: string) => ({
      confirmation: await digest(
        JSON.stringify([
          actor.teamId,
          actor.loginId,
          id,
          changes,
          event,
          state,
        ]),
      ),
      answered: (JSON.parse(state) as [string, number, string][])
        .filter(([, , attendance]) => attendance !== 'unanswered')
        .map(([memberId]) => memberId),
    });
    const preview = await confirmationFor(exclusions ?? '[]', previous);
    if (preview.answered.length && confirmation !== preview.confirmation)
      return failure(c, 'VERSION_CONFLICT', preview);
    const now = clock(),
      at = new Date(now).toISOString(),
      identity = sessionBindings(actor, now);
    const marker = 'EXISTS(SELECT 1 FROM audit_logs WHERE id=?)';
    const [active, exists, valid, staged, updated] = await db.batch<{
      active?: number;
      found?: number;
      valid?: number;
      menuOpen?: number;
      menusRetained?: number;
    }>([
      db.prepare(`SELECT ${currentSession} AS active`).bind(...identity),
      db
        .prepare(
          `SELECT 1 AS found,${lunchMenuEditOpen('?')} AS menuOpen,
            NOT EXISTS(SELECT 1 FROM event_lunch_menus l WHERE l.team_id=e.team_id AND l.event_id=e.id AND l.menu_number>?) AS menusRetained
            FROM events e WHERE e.team_id=? AND e.id=? AND e.deleted_at IS NULL`,
        )
        .bind(now, menus?.length ?? 0, team, id),
      db
        .prepare(
          `SELECT (?5=0 OR ((SELECT count(*) FROM members m WHERE ${eligible})<=500 AND (SELECT count(*) FROM event_participants WHERE team_id=?1 AND event_id=?4)<=500 AND (?2!='members' OR (SELECT count(*) FROM members m WHERE ${eligible})=?6))) AS valid`,
        )
        .bind(...scope, Number(targetChanged), targetFilter?.length ?? 0),
      db
        .prepare(
          `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,before_json,created_at,operation_key)
       SELECT ?5,e.team_id,?6,?7,?11,'event',e.id,${auditedEvent},?8,?13 FROM events e
       WHERE e.team_id=?1 AND e.id=?4 AND e.deleted_at IS NULL AND (${rowJSON})=?9 AND (?12=0 OR ${exclusionState}=?10)
       AND (?14=0 OR (${lunchMenuEditOpen('?15')} AND NOT EXISTS(
         SELECT 1 FROM event_lunch_menus l WHERE l.team_id=e.team_id AND l.event_id=e.id AND l.menu_number>?14))) AND ${currentSession}
       AND (?12=0 OR ((SELECT count(*) FROM members m WHERE ${eligible})<=500 AND (SELECT count(*) FROM event_participants WHERE team_id=?1 AND event_id=?4)<=500))
       AND (?12=0 OR ?2 != 'members' OR (SELECT count(*) FROM members m WHERE ${eligible})=?)`,
        )
        .bind(
          ...scope,
          auditId,
          actor.loginId,
          actor.loginName,
          at,
          previous,
          exclusions ?? '[]',
          action,
          Number(targetChanged),
          operationKey,
          menus?.length ?? 0,
          now,
          ...identity,
          targetFilter?.length ?? 0,
        ),
      db
        .prepare(
          `UPDATE events SET title=?,event_type=?,event_date=?,meeting_time=?,start_time=?,end_time=?,location=?,map_url=?,opponent=?,description=?,response_deadline=?,carpool_enabled=?,lunch_enabled=?,status=?,target_type=?,target_filter=?,updated_at=?,lunch_menu_custom=max(lunch_menu_custom,?) WHERE team_id=? AND id=? AND ${marker}`,
        )
        .bind(
          ...eventValues(effectiveChanges),
          targetType,
          filter,
          at,
          Number(!!menus),
          team,
          id,
          auditId,
        ),
      db
        .prepare(
          `SELECT CASE WHEN changes()!=1 AND ${marker} THEN json('invalid') END`,
        )
        .bind(auditId),
      ...(menus
        ? saveEventLunchMenus(db, team, [id], auditId, menus)
        : changes.lunchEnabled
          ? [initializeLunchSnapshots(db, [auditId], now)]
          : []),
      ...(targetChanged
        ? [
            db
              .prepare(
                `UPDATE event_participants SET excluded_at=?5 WHERE team_id=?1 AND event_id=?4 AND excluded_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM members m WHERE m.id=event_participants.member_id AND ${eligible}) AND EXISTS(SELECT 1 FROM audit_logs WHERE id=?6)`,
              )
              .bind(...scope, at, auditId),
            db
              .prepare(
                `UPDATE event_participants SET excluded_at=NULL WHERE team_id=?1 AND event_id=?4 AND excluded_at IS NOT NULL
      AND EXISTS (SELECT 1 FROM members m WHERE m.id=event_participants.member_id AND ${eligible}) AND EXISTS(SELECT 1 FROM audit_logs WHERE id=?5)`,
              )
              .bind(...scope, auditId),
            db
              .prepare(
                `INSERT INTO event_participants(team_id,event_id,member_id) SELECT m.team_id,?4,m.id FROM members m
      WHERE ${eligible} AND EXISTS(SELECT 1 FROM audit_logs WHERE id=?5) AND NOT EXISTS(SELECT 1 FROM event_participants WHERE team_id=?1 AND event_id=?4 AND member_id=m.id)`,
              )
              .bind(...scope, auditId),
          ]
        : []),
      db
        .prepare(
          `UPDATE audit_logs SET after_json=(SELECT CASE WHEN ? IS NULL THEN ${auditedEvent} ELSE json_set(${auditedEvent},'$.operationDigest',?,'$.result',json_object('id',e.id)) END FROM events e WHERE e.team_id=? AND e.id=?) WHERE id=?`,
        )
        .bind(fingerprint, fingerprint, team, id, auditId),
      db
        .prepare(
          `SELECT CASE WHEN EXISTS(SELECT 1 FROM audit_logs WHERE id=? AND after_json IS NULL) THEN json('invalid') END`,
        )
        .bind(auditId),
      ...recordEventNotifications(db, team, [auditId], now),
    ]);
    if (!active.results[0]?.active) return failure(c, 'UNAUTHORIZED');
    const eventState = exists.results[0];
    if (!eventState?.found) return failure(c, 'NOT_FOUND');
    if (menus && !eventState.menuOpen) return failure(c, 'EVENT_CLOSED');
    if (menus && !eventState.menusRetained)
      return failure(c, 'VALIDATION_ERROR');
    if (!valid.results[0]?.valid) return failure(c, 'VALIDATION_ERROR');
    if (!staged.meta.changes) {
      const latest = await visible();
      return latest
        ? failure(
            c,
            'VERSION_CONFLICT',
            await confirmationFor((await snapshot()) ?? '[]', latest.snapshot),
          )
        : failure(c, 'NOT_FOUND');
    }
    if (updated.meta.changes !== 1) throw new Error('Event edit not committed');
    return success(c, { id });
  });
};
