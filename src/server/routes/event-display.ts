import {
  eventDutyChange,
  type EventPhotoSlot,
} from '../../shared/event-display';
import { compareMemberDisplay } from '../../shared/member-order';
import { failure, success, type Ctx } from '../security/http';
import { currentSession, sessionBindings } from '../security/session';
import {
  clearLunchImageObservation,
  isImageType,
  isTeamMenuImageKey,
  lunchImageRetired,
  readMenuImageUpload,
  storeMenuImage,
} from '../services/menu-image';
import { lunchMenuEditOpen } from './event-lunch-menus';

const visible = 'e.team_id=? AND e.id=? AND e.deleted_at IS NULL';
const dutyOpen = "e.status='scheduled'";
const photosOpen = `e.lunch_enabled=1 AND ${lunchMenuEditOpen('?')}`;
const photoColumns = {
  1: 'lunch_photo_1_key',
  2: 'lunch_photo_2_key',
} as const;
const photoSlots = [1, 2] as const;
const revisionPattern = /^[a-f0-9]{64}$/;
function photoSlot(c: Ctx): EventPhotoSlot | undefined {
  const value = c.req.param('slot');
  if (value === '1' || value === '2') return value === '1' ? 1 : 2;
}

const validSurname = `(? IS NULL OR EXISTS (SELECT 1 FROM members m
  WHERE m.team_id=e.team_id AND m.status='active' AND m.last_name=?))`;

type DisplayRow = {
  dutySurname: string | null;
  lunch_photo_1_key: string | null;
  lunch_photo_2_key: string | null;
  dutyOpen: number;
  photosOpen: number;
};

function loadDisplay(c: Ctx, id: string, now: number) {
  return c.env.DB.prepare(
    `SELECT e.duty_surname AS dutySurname,e.lunch_photo_1_key,e.lunch_photo_2_key,
      (${dutyOpen}) AS dutyOpen,(${photosOpen}) AS photosOpen FROM events e WHERE ${visible}`,
  )
    .bind(now, c.get('principal').teamId, id)
    .first<DisplayRow>();
}

function photoView(
  slot: EventPhotoSlot,
  eventId: string,
  teamId: string,
  key: string | null,
) {
  if (key && !isTeamMenuImageKey(key, teamId))
    throw new Error('Event photo key is outside the team scope');
  const revision = key?.slice(-64) ?? null;
  return {
    slot,
    revision,
    url: revision
      ? `/api/events/${encodeURIComponent(eventId)}/display/photos/${slot}?v=${revision}`
      : null,
  };
}

export const readEventDisplay = (clock: () => number) => async (c: Ctx) => {
  const id = c.req.param('id');
  if (!id) return failure(c, 'NOT_FOUND');
  const actor = c.get('principal');
  const event = await loadDisplay(c, id, clock());
  if (!event) return failure(c, 'NOT_FOUND');
  const editableDuty = actor.role === 'admin' && !!event.dutyOpen;
  const editablePhotos = actor.role === 'admin' && !!event.photosOpen;
  let dutyOptions: string[] | undefined;
  if (editableDuty) {
    const { results } = await c.env.DB.prepare(
      `SELECT id,last_name AS surname,grade,furigana,display_order AS displayOrder
       FROM members WHERE team_id=? AND status='active'`,
    )
      .bind(actor.teamId)
      .all<{
        id: string;
        surname: string;
        grade: number;
        furigana: string | null;
        displayOrder: number | null;
      }>();
    dutyOptions = [
      ...new Set(
        results.sort(compareMemberDisplay).map(({ surname }) => surname),
      ),
    ];
  }
  return success(c, {
    dutySurname: event.dutySurname,
    ...(dutyOptions && { dutyOptions }),
    editableDuty,
    editablePhotos,
    photos: photoSlots.map((slot) =>
      photoView(slot, id, actor.teamId, event[photoColumns[slot]]),
    ),
  });
};

type EventDisplayChange = {
  baseline: string | null;
  value: string | null;
  slot?: EventPhotoSlot;
};

async function saveDisplay(
  c: Ctx,
  id: string,
  { baseline, value, slot }: EventDisplayChange,
  now: number,
) {
  const actor = c.get('principal');
  const db = c.env.DB;
  const target = [actor.teamId, id];
  const imageKey = slot ? value : null;
  const column = slot ? photoColumns[slot] : 'duty_surname';
  const editable = slot ? photosOpen : dutyOpen;
  const valid = slot ? '1' : validSurname;
  const conditions = slot ? [now] : [value, value];
  const at = new Date(now).toISOString();
  const identity = sessionBindings(actor, now);
  const receipt = crypto.randomUUID();
  const marker = 'EXISTS(SELECT 1 FROM audit_logs WHERE id=?)';
  const snapshot = (valueSql: string) =>
    slot
      ? `json_object('slot',${slot},'revision',substr(${valueSql},-64))`
      : `json_object('dutySurname',${valueSql})`;

  const [active, state, staged, updated] = await db.batch<{
    active?: number;
    retired?: number;
    current?: string | null;
    editable?: number;
    valid?: number;
  }>([
    db
      .prepare(
        `SELECT ${currentSession} AS active,${lunchImageRetired} AS retired`,
      )
      .bind(...identity, imageKey),
    db
      .prepare(
        `SELECT e.${column} AS current,(${editable}) AS editable,(${valid}) AS valid
         FROM events e WHERE ${visible}`,
      )
      .bind(...conditions, ...target),
    db
      .prepare(
        `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,before_json,after_json,created_at)
         SELECT ?,e.team_id,?,?,?,'event',e.id,${snapshot(`e.${column}`)},${snapshot('?')},?
         FROM events e WHERE ${visible} AND (${editable}) AND (${valid})
           AND e.${column} IS ? AND e.${column} IS NOT ? AND ${currentSession}
           AND NOT ${lunchImageRetired}`,
      )
      .bind(
        receipt,
        actor.loginId,
        actor.loginName,
        slot ? 'update_event_lunch_photo' : 'update_event_duty',
        value,
        at,
        ...target,
        ...conditions,
        baseline,
        value,
        ...identity,
        imageKey,
      ),
    db
      .prepare(
        `UPDATE events SET ${column}=? WHERE team_id=? AND id=? AND ${marker}`,
      )
      .bind(value, ...target, receipt),
    db
      .prepare(
        `SELECT CASE WHEN changes()!=1 AND ${marker} THEN json('invalid') END`,
      )
      .bind(receipt),
    ...(imageKey ? [clearLunchImageObservation(db, imageKey, receipt)] : []),
  ]);
  if (!active.results[0]?.active) return failure(c, 'UNAUTHORIZED');
  const observed = state.results[0];
  if (!observed) return failure(c, 'NOT_FOUND');
  if (!observed.editable) return failure(c, 'EVENT_CLOSED');
  if (observed.current !== baseline || active.results[0]?.retired)
    return failure(c, 'VERSION_CONFLICT');
  if (value !== baseline) {
    if (!observed.valid) return failure(c, 'VALIDATION_ERROR');
    if (staged.meta.changes !== 1 || updated.meta.changes !== 1)
      throw new Error('Event display write did not commit');
  }
  return success(
    c,
    slot ? photoView(slot, id, actor.teamId, value) : { dutySurname: value },
  );
}

export const writeEventDuty = (clock: () => number) => async (c: Ctx) => {
  if (c.get('principal').role !== 'admin') return failure(c, 'FORBIDDEN');
  const id = c.req.param('id');
  if (!id) return failure(c, 'NOT_FOUND');
  const parsed = eventDutyChange.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return failure(c, 'INVALID_REQUEST');
  const { surname, baseline } = parsed.data;
  return saveDisplay(c, id, { value: surname, baseline }, clock());
};

export const writeEventPhoto =
  (clock: () => number, action: 'put' | 'delete') => async (c: Ctx) => {
    const actor = c.get('principal');
    if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
    const id = c.req.param('id');
    if (!id) return failure(c, 'NOT_FOUND');
    const slot = photoSlot(c);
    const precondition = c.req
      .header('If-Match')
      ?.match(/^"(empty|[a-f0-9]{64})"$/);
    if (!slot || !precondition) return failure(c, 'INVALID_REQUEST');
    const event = await loadDisplay(c, id, clock());
    if (!event) return failure(c, 'NOT_FOUND');
    if (!event.photosOpen) return failure(c, 'EVENT_CLOSED');
    const baseline = event[photoColumns[slot]];
    const previous = photoView(slot, id, actor.teamId, baseline);
    if (precondition[1] !== (previous.revision ?? 'empty'))
      return failure(c, 'VERSION_CONFLICT');

    let value: string | null = null;
    if (action === 'put') {
      const image = await readMenuImageUpload(c.req.raw);
      if (!image) return failure(c, 'VALIDATION_ERROR');
      const bucket = c.env.LUNCH_IMAGES;
      if (!bucket) throw new Error('Lunch image bucket is missing');
      value = await storeMenuImage(
        c.env.DB,
        bucket,
        actor.teamId,
        baseline,
        image,
      );
    }
    return saveDisplay(c, id, { value, baseline, slot: slot }, clock());
  };

export async function readEventPhoto(c: Ctx) {
  const id = c.req.param('id');
  if (!id) return failure(c, 'NOT_FOUND');
  const slot = photoSlot(c);
  const versions = new URL(c.req.url).searchParams.getAll('v');
  if (!slot || versions.length !== 1 || !revisionPattern.test(versions[0]))
    return failure(c, 'INVALID_REQUEST');
  const actor = c.get('principal');
  const key = await c.env.DB.prepare(
    `SELECT e.${photoColumns[slot]} AS imageKey FROM events e WHERE ${visible}`,
  )
    .bind(actor.teamId, id)
    .first<string>('imageKey');
  if (
    !key ||
    !isTeamMenuImageKey(key, actor.teamId) ||
    versions[0] !== key.slice(-64)
  )
    return failure(c, 'NOT_FOUND');
  const bucket = c.env.LUNCH_IMAGES;
  if (!bucket) throw new Error('Lunch image bucket is missing');
  const object = await bucket.get(key);
  const type = object?.httpMetadata?.contentType;
  if (!object || !isImageType(type)) return failure(c, 'NOT_FOUND');
  return c.body(object.body, 200, {
    'Cache-Control': 'private, no-store',
    'Content-Type': type,
    'X-Content-Type-Options': 'nosniff',
  });
}
