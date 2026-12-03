import {
  driverDraft,
  driverPatch,
  type DriverRecord,
} from '../../shared/event-drivers';
import { operatorName } from '../security/answer-policy';
import { failure, success, type Ctx } from '../security/http';
import { currentSession, sessionBindings } from '../security/session';
import {
  committedOperation,
  operation,
  withOperation,
} from './operation-receipt';

const visibleEvent = 'e.team_id=? AND e.id=? AND e.deleted_at IS NULL';
const editableEvent = "e.carpool_enabled=1 AND e.status='scheduled'";
const driverEvent =
  'd.team_id=e.team_id AND d.event_id=e.id AND d.cancelled_at IS NULL';

export async function readEventDrivers(c: Ctx) {
  const actor = c.get('principal');
  if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
  const { results } = await c.env.DB.prepare(
    `SELECT (${editableEvent}) AS editable,d.id,d.display_name AS displayName,d.seats,d.version
     FROM events e LEFT JOIN event_drivers d ON ${driverEvent}
     WHERE ${visibleEvent} ORDER BY d.display_name,d.id`,
  )
    .bind(actor.teamId, c.req.param('id'))
    .all<
      (DriverRecord & { editable: 0 | 1 }) | { id: null; editable: 0 | 1 }
    >();
  if (!results.length) return failure(c, 'NOT_FOUND');
  return success(c, {
    editable: results[0].editable === 1,
    drivers: results.flatMap((row) =>
      row.id === null
        ? []
        : [
            {
              id: row.id,
              displayName: row.displayName,
              seats: row.seats,
              version: row.version,
            },
          ],
    ),
  });
}

const snapshot = `json_object('eventId',e.id,'displayName',coalesce(i.name,d.display_name),
  'seats',coalesce(i.seats,d.seats),'version',coalesce(i.revision+1,1),'cancelledAt',i.cancelled_at)`;

export const writeEventDriver = (clock: () => number) => async (c: Ctx) => {
  const actor = c.get('principal');
  if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
  const driverId = c.req.param('driverId');
  const eventId = c.req.param('id');
  const name = operatorName(c.req.header('X-Operator-Name'));
  const input = (driverId ? driverPatch : driverDraft).safeParse(
    await c.req.json().catch(() => null),
  );
  if (!eventId || name === undefined || !input.success)
    return failure(c, 'INVALID_REQUEST');
  const pending = await operation(c, input.data);
  if (pending.error) return pending.error;
  const { auditId, operationKey, fingerprint } = pending;

  return withOperation(c, operationKey, fingerprint, async () => {
    const now = clock();
    const at = new Date(now).toISOString();
    const identity = sessionBindings(actor, now);
    const db = c.env.DB;
    const team = actor.teamId;
    const id = driverId ?? crypto.randomUUID();
    const revision = 'version' in input.data ? input.data.version : null;
    const displayName =
      'displayName' in input.data ? input.data.displayName : null;
    const seats = 'seats' in input.data ? input.data.seats : null;
    const cancelledAt = 'cancelled' in input.data ? at : null;
    const action = cancelledAt
      ? 'cancel'
      : revision === null
        ? 'create'
        : 'update';
    const written = 'EXISTS(SELECT 1 FROM audit_logs WHERE id=?)';
    const [active, prior, staged, changed] = await db.batch<{
      active?: number;
      editable?: number;
      version?: number | null;
    }>([
      db.prepare(`SELECT ${currentSession} AS active`).bind(...identity),
      db
        .prepare(
          `SELECT (${editableEvent}) AS editable,d.version FROM events e
         LEFT JOIN event_drivers d ON ${driverEvent} AND d.id=? WHERE ${visibleEvent}`,
        )
        .bind(id, team, eventId),
      db
        .prepare(
          `WITH input(id,name,seats,revision,cancelled_at,digest) AS (VALUES (?,?,?,?,?,?))
         INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,before_json,after_json,created_at,operation_key)
         SELECT ?,e.team_id,?,?,?,'event_driver',i.id,
           CASE WHEN d.id IS NOT NULL THEN json_object('eventId',e.id,'displayName',d.display_name,'seats',d.seats,'version',d.version,'cancelledAt',d.cancelled_at) END,
           CASE WHEN i.digest IS NULL THEN ${snapshot}
             ELSE json_object('operationDigest',i.digest,'result',json_object('id',i.id),'changes',${snapshot}) END,?,?
         FROM events e CROSS JOIN input i LEFT JOIN event_drivers d ON ${driverEvent} AND d.id=i.id
         WHERE ${visibleEvent} AND ${editableEvent} AND (i.revision IS NULL OR d.version=i.revision)
           AND ${currentSession}`,
        )
        .bind(
          id,
          displayName,
          seats,
          revision,
          cancelledAt,
          fingerprint,
          auditId,
          actor.loginId,
          name ?? '（未設定）',
          action,
          at,
          operationKey,
          team,
          eventId,
          ...identity,
        ),
      revision === null
        ? db
            .prepare(
              `INSERT INTO event_drivers(id,team_id,event_id,display_name,seats)
             SELECT ?,?,?,?,? WHERE ${written}`,
            )
            .bind(id, team, eventId, displayName, seats, auditId)
        : db
            .prepare(
              `UPDATE event_drivers SET display_name=coalesce(?,display_name),
             seats=coalesce(?,seats),cancelled_at=?,version=version+1
             WHERE team_id=? AND event_id=? AND id=? AND version=? AND cancelled_at IS NULL AND ${written}`,
            )
            .bind(
              displayName,
              seats,
              cancelledAt,
              team,
              eventId,
              id,
              revision,
              auditId,
            ),
      db
        .prepare(
          `SELECT CASE WHEN changes()!=1 AND ${written} THEN json('invalid') END`,
        )
        .bind(auditId),
      db
        .prepare(
          `UPDATE event_carpool_plans SET input=NULL WHERE team_id=? AND event_id=? AND ${written}`,
        )
        .bind(team, eventId, auditId),
    ]);
    if (!active.results[0]?.active) return failure(c, 'UNAUTHORIZED');
    const state = prior.results[0];
    if (!state) return failure(c, 'NOT_FOUND');
    if (revision !== null && state.version == null)
      return (
        (await committedOperation(c, operationKey, fingerprint)) ??
        failure(c, 'NOT_FOUND')
      );
    if (!state.editable) return failure(c, 'FORBIDDEN');
    if (revision !== null && state.version !== revision)
      return failure(c, 'VERSION_CONFLICT');
    if (staged.meta.changes !== 1 || changed.meta.changes !== 1)
      throw new Error('Driver write did not commit');
    return success(c, { id });
  });
};
