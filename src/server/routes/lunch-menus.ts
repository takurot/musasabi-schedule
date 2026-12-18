import {
  lunchMenuNumber,
  defaultLunchMenuNumbers,
  lunchMenuUpdate,
  type LunchMenu,
} from '../../shared/lunch-menu';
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

type MenuNumber = LunchMenu['menuNumber'];
export type LunchMenuRow = {
  menuNumber: MenuNumber;
  name: string | null;
  priceYen: number | null;
  description: string | null;
  enabled: number;
  imageKey: string | null;
};
type Changes =
  | {
      name: string | null;
      price_yen: number | null;
      description: string | null;
      enabled: number;
    }
  | { image_key: string | null };

const projection =
  'menu_number AS menuNumber,name,price_yen AS priceYen,description,enabled,image_key AS imageKey';
const snapshot = `SELECT json_object('name',name,'priceYen',price_yen,'description',description,
  'enabled',enabled,'imagePresent',image_key IS NOT NULL) FROM lunch_menus WHERE team_id=? AND menu_number=?`;
const slot = 'team_id=? AND menu_number=?';

function menuNumber(c: Ctx, event = false) {
  const input = c.req.param('number') ?? '';
  if (
    !/^[1-7]$/.test(input) ||
    (!event && Number(input) > defaultLunchMenuNumbers.length)
  )
    return null;
  const parsed = lunchMenuNumber.safeParse(Number(input));
  return parsed.success ? parsed.data : null;
}

export function projectLunchMenu(
  number: MenuNumber,
  row: LunchMenuRow | undefined | null,
  imagePath = `/api/lunch-menus/${number}/image`,
): LunchMenu {
  const digest = row?.imageKey?.slice(-64);
  return {
    menuNumber: number,
    name: row?.name ?? null,
    priceYen: row?.priceYen ?? null,
    description: row?.description ?? null,
    enabled: row?.enabled !== 0,
    imageUrl:
      digest && /^[a-f0-9]{64}$/.test(digest)
        ? `${imagePath}?v=${digest}`
        : null,
  };
}

export async function readLunchMenus(c: Ctx) {
  const actor = c.get('principal');
  if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
  const { results } = await c.env.DB.prepare(
    `SELECT ${projection} FROM lunch_menus WHERE team_id=?`,
  )
    .bind(actor.teamId)
    .all<LunchMenuRow>();
  const menus = defaultLunchMenuNumbers.map((number) =>
    projectLunchMenu(
      number,
      results.find((row) => row.menuNumber === number),
    ),
  );
  return success(c, { menus });
}

async function saveMenu(
  c: Ctx,
  number: MenuNumber,
  changes: Changes,
  now: number,
) {
  const { DB: db } = c.env;
  const actor = c.get('principal');
  const { teamId: team, loginId } = actor;
  const identity = sessionBindings(actor, now);
  const receipt = crypto.randomUUID();
  const at = new Date(now).toISOString();
  const fields = Object.keys(changes);
  const values = Object.values(changes);
  const changed =
    'image_key' in changes
      ? `? IS NOT (SELECT image_key FROM lunch_menus WHERE ${slot})`
      : `NOT EXISTS(SELECT 1 FROM lunch_menus WHERE ${slot} AND ${fields.map((col) => col + ' IS ?').join(' AND ')})`;
  const checkValues =
    'image_key' in changes
      ? [changes.image_key, team, number]
      : [team, number, ...values];
  const marker = 'EXISTS(SELECT 1 FROM audit_logs WHERE id=?)';
  const imageKey = 'image_key' in changes ? changes.image_key : null;
  const [active, staged, , , , , result] = await db.batch<
    LunchMenuRow & { active?: number; retired?: number }
  >([
    db
      .prepare(
        `SELECT ${currentSession} AS active,${lunchImageRetired} AS retired`,
      )
      .bind(...identity, imageKey),
    db
      .prepare(
        `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,before_json,created_at)
      SELECT ?,?,?,?,'update','lunch_menu',?,(${snapshot}),? WHERE ${currentSession} AND ${changed} AND NOT ${lunchImageRetired}`,
      )
      .bind(
        receipt,
        team,
        loginId,
        actor.loginName,
        String(number),
        team,
        number,
        at,
        ...identity,
        ...checkValues,
        imageKey,
      ),
    db
      .prepare(
        `INSERT INTO lunch_menus(team_id,menu_number,${fields.join(',')})
      SELECT ?,?,${fields.map(() => '?').join(',')} WHERE ${marker}
      ON CONFLICT(team_id,menu_number) DO UPDATE SET ${fields.map((col) => col + '=excluded.' + col).join(',')}`,
      )
      .bind(team, number, ...values, receipt),
    db
      .prepare(
        `SELECT CASE WHEN changes()!=1 AND ${marker} THEN json('invalid') END`,
      )
      .bind(receipt),
    db
      .prepare(`UPDATE audit_logs SET after_json=(${snapshot}) WHERE id=?`)
      .bind(team, number, receipt),
    db
      .prepare(
        "SELECT CASE WHEN EXISTS(SELECT 1 FROM audit_logs WHERE id=? AND after_json IS NULL) THEN json('invalid') END",
      )
      .bind(receipt),
    db
      .prepare(`SELECT ${projection} FROM lunch_menus WHERE ${slot}`)
      .bind(team, number),
    ...(imageKey ? [clearLunchImageObservation(db, imageKey, receipt)] : []),
  ]);
  if (!active.results[0]?.active) return failure(c, 'UNAUTHORIZED');
  if (active.results[0]?.retired) return failure(c, 'VERSION_CONFLICT');
  if (staged.meta.changes && !result.results[0])
    throw new Error('Lunch menu write did not commit');
  return success(c, projectLunchMenu(number, result.results[0]));
}

export const writeLunchMenu = (clock: () => number) => async (c: Ctx) => {
  if (c.get('principal').role !== 'admin') return failure(c, 'FORBIDDEN');
  const number = menuNumber(c);
  if (number === null) return failure(c, 'INVALID_REQUEST');
  const body = await c.req.json().catch(() => undefined);
  if (body === undefined) return failure(c, 'INVALID_REQUEST');
  const parsed = lunchMenuUpdate.safeParse(body);
  if (!parsed.success) return failure(c, 'VALIDATION_ERROR');
  return saveMenu(
    c,
    number,
    {
      name: parsed.data.name,
      price_yen: parsed.data.priceYen,
      description: parsed.data.description,
      enabled: Number(parsed.data.enabled),
    },
    clock(),
  );
};

export const writeLunchMenuImage =
  (clock: () => number, action: 'put' | 'delete') => async (c: Ctx) => {
    const actor = c.get('principal');
    if (actor.role !== 'admin') return failure(c, 'FORBIDDEN');
    const number = menuNumber(c);
    if (number === null) return failure(c, 'INVALID_REQUEST');

    let key = null;
    if (action === 'put') {
      const image = await readMenuImageUpload(c.req.raw);
      if (!image) return failure(c, 'VALIDATION_ERROR');
      const bucket = c.env.LUNCH_IMAGES;
      if (!bucket) throw new Error('Lunch image bucket is missing');
      const db = c.env.DB;
      const currentKey = await db
        .prepare(`SELECT image_key FROM lunch_menus WHERE ${slot}`)
        .bind(actor.teamId, number)
        .first<string>('image_key');
      key = await storeMenuImage(db, bucket, actor.teamId, currentKey, image);
    }
    return saveMenu(c, number, { image_key: key }, clock());
  };

export async function readLunchMenuImage(c: Ctx) {
  const actor = c.get('principal');
  const eventId = c.req.param('id');
  if (!eventId && actor.role !== 'admin') return failure(c, 'FORBIDDEN');
  const number = menuNumber(c, !!eventId);
  if (number === null) return failure(c, 'INVALID_REQUEST');
  const versions = new URL(c.req.url).searchParams.getAll('v');
  const [version] = versions;
  if (
    versions.length > 1 ||
    (version !== undefined && !/^[a-f0-9]{64}$/.test(version))
  )
    return failure(c, 'INVALID_REQUEST');
  const { DB: db, LUNCH_IMAGES: bucket } = c.env;
  const read = eventId
    ? db
        .prepare(
          `SELECT l.image_key FROM event_lunch_menus l JOIN events e ON e.team_id=l.team_id AND e.id=l.event_id
      WHERE l.team_id=? AND l.menu_number=? AND e.id=? AND e.deleted_at IS NULL`,
        )
        .bind(actor.teamId, number, eventId)
    : db
        .prepare(`SELECT image_key FROM lunch_menus WHERE ${slot}`)
        .bind(actor.teamId, number);
  const key = await read.first<string>('image_key');
  if (!key || !isTeamMenuImageKey(key, actor.teamId))
    return failure(c, 'NOT_FOUND');
  if (version !== undefined && version !== key.slice(-64))
    return failure(c, 'NOT_FOUND');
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
