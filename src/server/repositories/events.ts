import {
  lunchOrders,
  type EventDetail,
  type MonthlyReport,
  type Participant,
  type Summary,
} from '../../shared/schemas';
import { eventStatus } from '../../shared/jst';
import { compareMemberDisplay } from '../../shared/member-order';
import {
  defaultLunchMenuNumbers,
  lunchMenuNumbers,
} from '../../shared/lunch-menu';
import { answerDenial, eventEnd } from '../security/answer-policy';
import type { Role } from '../security/session';
import {
  attendanceValue,
  carpoolValue,
  effectiveCarpoolValue,
} from './answer-options';
import {
  lunchCount,
  lunchOrderJson,
  lunchQuantityForMenu,
} from './lunch-count';

const projection = `e.id,e.title,e.event_type AS eventType,e.event_date AS eventDate,
  e.meeting_time AS meetingTime,e.start_time AS startTime,e.end_time AS endTime,e.location,e.map_url AS mapUrl,e.opponent,e.description,
  e.response_deadline AS responseDeadline,e.carpool_enabled AS carpoolEnabled,e.lunch_enabled AS lunchEnabled,e.status`;
const visible = 'e.team_id=? AND e.deleted_at IS NULL';
const reportEvents = `${visible} AND e.status='scheduled' AND e.event_date BETWEEN ? AND ?`;
const visibleParticipants =
  'p.team_id=e.team_id AND p.event_id=e.id AND p.excluded_at IS NULL';
const memberName = `CASE WHEN s.member_name_display='last_name' AND ?='general'
  THEN m.last_name ELSE m.last_name || ' ' || m.first_name END`;
const count = (condition: string, name: string) =>
  `COUNT(CASE WHEN ${condition} THEN 1 END) AS ${name}`;
const countAttendance = [
  ...['present', 'absent', 'unanswered'].map((a) =>
    count(`p.attendance='${a}'`, a),
  ),
  count(`${attendanceValue('p.')}='late'`, 'late'),
  count(`${attendanceValue('p.')}='early'`, 'early'),
].join(',');
const summaryFields = [
  count('p.member_id IS NOT NULL', 'total'),
  countAttendance,
  count(`p.attendance='present' AND p.carpool='required'`, 'carpoolRequired'),
  count(
    `p.attendance='present' AND ${effectiveCarpoolValue('p.', 'e.carpool_enabled')}='not_required'`,
    'carpoolNotRequired',
  ),
  count(
    `${carpoolValue('p.')}='outbound' AND p.attendance='present'`,
    'carpoolOutbound',
  ),
  count(
    `${carpoolValue('p.')}='return' AND p.attendance='present'`,
    'carpoolReturn',
  ),
  count(
    `${carpoolValue('p.')}='round_trip' AND p.attendance='present'`,
    'carpoolRoundTrip',
  ),
  ...lunchMenuNumbers.map(
    (i) =>
      `SUM(CASE WHEN p.attendance='present' THEN ${lunchQuantityForMenu(i)} ELSE 0 END) AS lunch${i}`,
  ),
].join(',');

type EventRow = Omit<
  EventDetail,
  'carpoolEnabled' | 'lunchEnabled' | 'status'
> & {
  carpoolEnabled: 0 | 1;
  lunchEnabled: 0 | 1;
  status: 'scheduled' | 'cancelled';
};
function describe<T extends EventRow>(row: T, now: number) {
  const { carpoolEnabled, lunchEnabled, status, ...details } = row;
  return {
    ...details,
    carpoolEnabled: !!carpoolEnabled,
    lunchEnabled: !!lunchEnabled,
    status: eventStatus(status, row.eventDate, row.endTime, now),
  };
}
export async function getMonth(
  db: D1Database,
  team: string,
  month: string,
  now: number,
) {
  const { results } = await db
    .prepare(
      `SELECT ${projection},e.duty_surname AS dutySurname,${countAttendance},
         (${answerDenial("'general'", '?')}) IS NULL AS responseOpen
       FROM events e LEFT JOIN event_participants p ON ${visibleParticipants}
       WHERE ${visible} AND e.event_date >= ? AND e.event_date <= ?
       GROUP BY e.id ORDER BY e.event_date,e.start_time,e.id`,
    )
    .bind(now, team, `${month}-01`, `${month}-31`)
    .all<
      EventRow & {
        dutySurname: string | null;
        present: number;
        late: number;
        early: number;
        absent: number;
        unanswered: number;
        responseOpen: 0 | 1;
      }
    >();
  return {
    month,
    events: results.map((e) => ({
      ...describe(e, now),
      responseOpen: !!e.responseOpen,
    })),
  };
}
export async function getEvent(
  db: D1Database,
  team: string,
  id: string,
  now: number,
) {
  const row = await db
    .prepare(`SELECT ${projection} FROM events e WHERE ${visible} AND e.id=?`)
    .bind(team, id)
    .first<EventRow>();
  return row ? describe(row, now) : null;
}
export async function getParticipants(
  db: D1Database,
  team: string,
  id: string,
  now: number,
  role: Role,
) {
  const event = await getEvent(db, team, id, now);
  if (!event) return null;
  const rows = await db
    .prepare(
      `SELECT p.member_id AS id, ${memberName} AS name,
     CASE WHEN s.member_name_display='last_name' AND ?='general' THEN NULL ELSE m.furigana END AS visibleFurigana,m.furigana,m.grade,m.display_order AS displayOrder,
    ${attendanceValue('p.')} AS attendance,${effectiveCarpoolValue('p.', 'e.carpool_enabled')} AS carpool,p.lunch_type AS lunchType,${lunchCount()} AS lunchQuantity,
    ${lunchOrderJson()} AS lunchOrdersJson,p.remarks,p.version,p.updated_at AS updatedAt, (${answerDenial('?', '?')}) IS NULL AS canEdit
    FROM events e JOIN event_participants p ON ${visibleParticipants}
    JOIN members m ON m.team_id=p.team_id AND m.id=p.member_id
     LEFT JOIN team_settings s ON s.team_id=m.team_id
    WHERE ${visible} AND e.id=? ORDER BY p.member_id`,
    )
    .bind(role, role, role, now, team, id)
    .all<
      Omit<Participant, 'editable' | 'lunchOrders' | 'memberId'> & {
        id: string;
        canEdit: 0 | 1;
        visibleFurigana: string | null;
        lunchOrdersJson: string;
      }
    >();
  return {
    eventId: id,
    eventDate: event.eventDate,
    title: event.title,
    participants: rows.results
      .sort(compareMemberDisplay)
      .map(
        ({
          id: memberId,
          canEdit,
          furigana: _sortKey,
          visibleFurigana,
          lunchOrdersJson,
          ...row
        }) => {
          void _sortKey;
          return {
            ...row,
            memberId,
            furigana: visibleFurigana,
            lunchOrders: lunchOrders.parse(JSON.parse(lunchOrdersJson)),
            editable: !!canEdit,
          };
        },
      ),
  };
}
export async function getSummary(
  db: D1Database,
  team: string,
  id: string,
): Promise<Summary | null> {
  const row = await db
    .prepare(
      `SELECT e.id AS eventId,e.event_date AS eventDate,e.carpool_enabled AS carpoolEnabled,e.lunch_enabled AS lunchEnabled,${summaryFields},
        (SELECT json_group_array(json_object('menuNumber',m.menu_number,'name',m.name,'priceYen',m.price_yen))
         FROM event_lunch_menus m WHERE m.team_id=e.team_id AND m.event_id=e.id) AS menuPrices
    FROM events e LEFT JOIN event_participants p ON ${visibleParticipants} WHERE ${visible} AND e.id=? GROUP BY e.id`,
    )
    .bind(team, id)
    .first<
      {
        eventId: string;
        eventDate: string;
        carpoolEnabled: number;
        lunchEnabled: number;
        total: number;
        present: number;
        late: number;
        early: number;
        absent: number;
        unanswered: number;
        carpoolRequired: number;
        carpoolNotRequired: number;
        carpoolOutbound: number;
        carpoolReturn: number;
        carpoolRoundTrip: number;
        menuPrices: string;
      } & Record<`lunch${(typeof lunchMenuNumbers)[number]}`, number>
    >();
  if (!row) return null;
  const {
    eventId,
    eventDate,
    total,
    present,
    late,
    early,
    absent,
    unanswered,
  } = row;
  const prices = JSON.parse(row.menuPrices) as {
    menuNumber: number;
    name: string | null;
    priceYen: number | null;
  }[];
  const lastMenu = Math.max(
    defaultLunchMenuNumbers.length,
    ...prices.map(({ menuNumber }) => menuNumber),
    ...lunchMenuNumbers.filter((number) => row[`lunch${number}`] > 0),
  );
  const byType = lunchMenuNumbers
    .slice(0, lastMenu)
    .map((number) => row[`lunch${number}`]);
  const menus = lunchMenuNumbers.slice(0, lastMenu).map((menuNumber, index) => {
    const menu = prices.find((item) => item.menuNumber === menuNumber);
    const priceYen = menu?.priceYen ?? null;
    const count = byType[index];
    return {
      menuNumber,
      name: menu?.name ?? null,
      priceYen,
      subtotalYen:
        count === 0 ? 0 : priceYen === null ? null : count * priceYen,
    };
  });
  return {
    eventId,
    eventDate,
    total,
    present,
    late,
    early,
    absent,
    unanswered,
    responseRate: total ? (present + absent) / total : null,
    attendanceRate: total ? present / total : null,
    carpool: row.carpoolEnabled
      ? {
          required: row.carpoolRequired,
          notRequired: row.carpoolNotRequired,
          unanswered: 0,
          outbound: row.carpoolOutbound,
          returnOnly: row.carpoolReturn,
          roundTrip: row.carpoolRoundTrip,
        }
      : null,
    lunch: row.lunchEnabled
      ? {
          byType,
          total: byType.reduce((sum, n) => sum + n, 0),
          pricing: {
            menus,
            totalYen: menus.some(({ subtotalYen }) => subtotalYen === null)
              ? null
              : menus.reduce(
                  (sum, { subtotalYen }) => sum + (subtotalYen ?? 0),
                  0,
                ),
          },
        }
      : null,
  };
}

export async function getEventAttendanceExport(
  db: D1Database,
  team: string,
  id: string,
) {
  const { results } = await db
    .prepare(
      `SELECT e.event_date AS date,e.carpool_enabled AS carpoolEnabled,e.lunch_enabled AS lunchEnabled,
        m.last_name || ' ' || m.first_name AS name,m.grade,${attendanceValue('p.')} AS attendance,${effectiveCarpoolValue('p.', 'e.carpool_enabled')} AS carpool,${lunchOrderJson()} AS lunchOrdersJson
      FROM events e LEFT JOIN event_participants p ON ${visibleParticipants}
      LEFT JOIN members m ON m.team_id=p.team_id AND m.id=p.member_id
      WHERE ${visible} AND e.id=? ORDER BY p.member_id`,
    )
    .bind(team, id)
    .all<
      { date: string; carpoolEnabled: 0 | 1; lunchEnabled: 0 | 1 } & (
        | (Pick<Participant, 'name' | 'grade' | 'attendance' | 'carpool'> & {
            lunchOrdersJson: string;
          })
        | { name: null }
      )
    >();
  const event = results[0];
  if (!event) return null;
  return {
    date: event.date,
    carpoolEnabled: event.carpoolEnabled,
    lunchEnabled: event.lunchEnabled,
    participants: results
      .filter((row) => row.name !== null)
      .map(({ lunchOrdersJson, ...row }) => ({
        ...row,
        lunchOrders: lunchOrders.parse(JSON.parse(lunchOrdersJson)),
      })),
  };
}

export async function getMonthlyReport(
  db: D1Database,
  team: string,
  month: string,
  now: number,
  role: Role,
): Promise<MonthlyReport> {
  const { results } = await db
    .prepare(
      `WITH eligible_events AS (
        SELECT e.id,e.team_id,${eventEnd} <= ? AS finished
        FROM events e WHERE ${reportEvents}
      )
      SELECT m.id AS memberId,${memberName} AS name,m.grade,COUNT(*) AS total,${countAttendance},
        CAST(COUNT(CASE WHEN e.finished AND p.attendance='present' THEN 1 END) AS REAL)
        / NULLIF(COUNT(CASE WHEN e.finished AND p.attendance IN ('present','absent') THEN 1 END),0) AS attendanceRate
      FROM eligible_events e JOIN event_participants p ON ${visibleParticipants}
      JOIN members m ON m.team_id=p.team_id AND m.id=p.member_id
      LEFT JOIN team_settings s ON s.team_id=m.team_id
      GROUP BY m.team_id,m.id ORDER BY m.grade,m.id`,
    )
    .bind(now, team, `${month}-01`, `${month}-31`, role)
    .all<MonthlyReport['members'][number]>();
  return { month, members: results };
}

export async function getMonthlyAttendance(
  db: D1Database,
  team: string,
  month: string,
) {
  const { results } = await db
    .prepare(
      `SELECT e.event_date AS date,e.title,m.last_name || ' ' || m.first_name AS name,m.grade,${attendanceValue('p.')} AS attendance
    FROM events e JOIN event_participants p ON ${visibleParticipants}
    JOIN members m ON m.team_id=p.team_id AND m.id=p.member_id
    WHERE ${reportEvents}
    ORDER BY e.event_date,e.start_time,e.id,m.grade,m.id`,
    )
    .bind(team, `${month}-01`, `${month}-31`)
    .all<
      Pick<Participant, 'name' | 'grade' | 'attendance'> & {
        date: string;
        title: string;
      }
    >();
  return results;
}
