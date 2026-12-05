import { defaultLunchMenuNumbers } from '../../shared/lunch-menu';
import { isAttending } from '../../shared/answer-options';
import {
  lunchOrders,
  type AnswerPatch,
  type ConfirmedAnswer,
} from '../../shared/schemas';
import { answerDenial } from '../security/answer-policy';
import {
  currentSession,
  sessionBindings,
  type Principal,
} from '../security/session';
import { mergeAnswer } from '../services/answer';
import {
  attendanceValue,
  carpoolValue,
  carpoolWithDefault,
  effectiveCarpoolValue,
} from './answer-options';
import {
  lunchCount,
  lunchOrderJson,
  lunchQuantityForMenu,
} from './lunch-count';

const columns = (prefix = '', carpool = carpoolValue(prefix)) =>
  `${prefix}event_id AS eventId,${prefix}member_id AS memberId,${attendanceValue(prefix)} AS attendance,${carpool} AS carpool,${prefix}lunch_type AS lunchType,${lunchCount(prefix)} AS lunchQuantity,${lunchOrderJson(prefix)} AS lunchOrdersJson,${prefix}remarks,${prefix}version,${prefix}updated_at AS updatedAt`;
const source = `FROM event_participants p JOIN events e ON e.team_id=p.team_id AND e.id=p.event_id
  WHERE p.team_id=? AND p.event_id=? AND p.member_id=? AND p.excluded_at IS NULL AND e.deleted_at IS NULL`;
const candidateNumber = "(candidate.value->>'$.menuNumber')";
const lunchOffered = `NOT EXISTS(SELECT 1 FROM json_each(?) candidate
  WHERE (candidate.value->>'$.quantity') > ${lunchQuantityForMenu(candidateNumber)}
  AND coalesce((SELECT m.enabled FROM event_lunch_menus m
    WHERE m.team_id=e.team_id AND m.event_id=e.id AND m.menu_number=${candidateNumber}),
    ${candidateNumber}<=${defaultLunchMenuNumbers.length})!=1)`;

type Denial = 'DEADLINE_EXCEEDED' | 'EVENT_CLOSED';
type AnswerRow = Omit<ConfirmedAnswer, 'lunchOrders'> & {
  lunchOrdersJson: string;
};
type Pending = AnswerRow & { carpoolEnabled: 0 | 1; lunchEnabled: 0 | 1 };
type Decision = Pending & { denial: Denial | null; lunchOffered: 0 | 1 };

function confirmed({ lunchOrdersJson, ...row }: AnswerRow): ConfirmedAnswer {
  return {
    ...row,
    lunchOrders: lunchOrders.parse(JSON.parse(lunchOrdersJson)),
  };
}

async function currentAnswer(
  db: D1Database,
  team: string,
  eventId: string,
  memberId: string,
) {
  return db
    .prepare(
      `SELECT ${columns('p.')},e.carpool_enabled AS carpoolEnabled,e.lunch_enabled AS lunchEnabled ${source}`,
    )
    .bind(team, eventId, memberId)
    .first<Pending>();
}

export async function saveAnswer(
  db: D1Database,
  principal: Principal,
  eventId: string,
  memberId: string,
  patch: AnswerPatch,
  clock: () => number,
) {
  const target = [principal.teamId, eventId, memberId] as const;
  const before = await currentAnswer(db, ...target);
  const values =
    before &&
    mergeAnswer(confirmed(before), patch, {
      // Feature flags are authoritative only inside the final transaction.
      carpoolEnabled: true,
      lunchEnabled: true,
    });
  const now = clock();
  const at = new Date(now).toISOString();
  const id = crypto.randomUUID();
  const identity = sessionBindings(principal, now);
  const {
    attendance,
    carpool,
    lunchType,
    lunchQuantity,
    lunchOrders: orders,
    remarks,
  } = values ?? {
    attendance: null,
    carpool: null,
    lunchType: null,
    lunchQuantity: null,
    lunchOrders: [],
    remarks: null,
  };
  const orderJson = JSON.stringify(orders);
  const attendanceDetail =
    attendance === 'late' || attendance === 'early' ? attendance : null;
  const carpoolDetail =
    carpool === 'outbound' || carpool === 'return' || carpool === 'round_trip'
      ? carpool
      : null;
  const defaultRide = Number(
    attendance !== null && isAttending(attendance) && carpool === 'unanswered',
  );
  const keepLunch =
    patch.lunchOrders === undefined &&
    patch.lunchType === undefined &&
    patch.lunchQuantity === undefined;
  const keepCarpool = patch.carpool === undefined;
  const [active, decision, staged, updated] = await db.batch([
    db.prepare(`SELECT ${currentSession} AS active`).bind(...identity),
    db
      .prepare(
        `SELECT ${columns('p.', effectiveCarpoolValue('p.', 'e.carpool_enabled'))},e.carpool_enabled AS carpoolEnabled,e.lunch_enabled AS lunchEnabled,
      ${answerDenial('?', '?')} AS denial, ${lunchOffered} AS lunchOffered ${source}`,
      )
      .bind(principal.role, now, orderJson, ...target),
    db
      .prepare(
        `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,before_json,after_json,created_at)
      SELECT ?,p.team_id,?,?,'update','answer',json_array(p.event_id,p.member_id),
       json_object('attendance',${attendanceValue('p.')},'carpool',${carpoolValue('p.')},'lunchType',p.lunch_type,'lunchQuantity',${lunchCount()},'lunchOrders',json(${lunchOrderJson()}),'remarks',p.remarks,'version',p.version),
       json_object('attendance',?,'carpool',${carpoolWithDefault('?', '?=1 AND e.carpool_enabled=1')},'lunchType',?,'lunchQuantity',?,'lunchOrders',json(?),'remarks',?,'version',p.version+1),?
      ${source} AND ${currentSession} AND (${answerDenial('?', '?')}) IS NULL
      AND p.version=? AND p.version<? AND p.version=? AND ? IS NOT NULL
      AND (e.carpool_enabled=1 OR ?='unanswered' OR ?=1) AND (e.lunch_enabled=1 OR ?=0 OR ?=1) AND ${lunchOffered}`,
      )
      .bind(
        id,
        principal.loginId,
        principal.loginName,
        attendance,
        defaultRide,
        carpool,
        lunchType,
        lunchQuantity,
        orderJson,
        remarks,
        at,
        ...target,
        ...identity,
        principal.role,
        now,
        patch.version,
        Number.MAX_SAFE_INTEGER,
        before?.version ?? null,
        attendance,
        carpool,
        Number(keepCarpool),
        lunchType,
        Number(keepLunch),
        orderJson,
      ),
    db
      .prepare(
        `UPDATE event_participants SET attendance=?,attendance_detail=?,
        carpool=${carpoolWithDefault('?', '?=1 AND EXISTS (SELECT 1 FROM events e WHERE e.team_id=event_participants.team_id AND e.id=event_participants.event_id AND e.carpool_enabled=1)')},
        carpool_detail=?,lunch_type=?,lunch_quantity=NULLIF(?,0),lunch_orders=?,remarks=?,version=version+1,updated_at=?,updated_by_role=?,updated_by_name=?
      WHERE team_id=? AND event_id=? AND member_id=? AND changes()=1 AND EXISTS(SELECT 1 FROM audit_logs WHERE id=?)
      RETURNING ${columns()}`,
      )
      .bind(
        attendanceDetail ? 'present' : attendance,
        attendanceDetail,
        defaultRide,
        carpoolDetail ? 'required' : carpool,
        carpoolDetail,
        lunchType,
        lunchQuantity,
        orders.length > 1 ? orderJson : null,
        remarks,
        at,
        principal.role,
        principal.loginName,
        ...target,
        id,
      ),
    // Force batch rollback if a write hook suppressed the guarded UPDATE after staging audit.
    db
      .prepare(
        "SELECT CASE WHEN changes()=0 AND EXISTS(SELECT 1 FROM audit_logs WHERE id=?) THEN json('invalid') END",
      )
      .bind(id),
    db
      .prepare(
        `UPDATE sessions SET last_used_at=max(last_used_at,?) WHERE id_hash=? AND EXISTS(SELECT 1 FROM audit_logs WHERE id=?)`,
      )
      .bind(at, principal.idHash, id),
  ]);
  const saved = updated.results[0] as AnswerRow | undefined;
  if (saved) return { saved: confirmed(saved) } as const;
  if (staged.meta.changes) throw new Error('Answer write did not commit');
  if (!(active.results[0] as { active?: number } | undefined)?.active)
    return { code: 'UNAUTHORIZED' } as const;
  const latest = decision.results[0] as Decision | undefined;
  if (!latest) return { code: 'NOT_FOUND' } as const;
  if (latest.denial) return { code: latest.denial } as const;
  if (latest.version !== patch.version || latest.version !== before?.version)
    return { code: 'VERSION_CONFLICT', latest: confirmed(latest) } as const;
  if (
    !values ||
    latest.version === Number.MAX_SAFE_INTEGER ||
    (!latest.carpoolEnabled && carpool !== 'unanswered' && !keepCarpool) ||
    (!latest.lunchEnabled && lunchType !== 0 && !keepLunch) ||
    !latest.lunchOffered
  )
    return { code: 'VALIDATION_ERROR' } as const;
  throw new Error('Guarded answer write did not commit');
}
