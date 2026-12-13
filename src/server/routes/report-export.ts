import {
  csvIntentHeader,
  eventCsvOptions,
  monthlyCsvOptions,
} from '../../shared/csv-export';
import { attendanceBreakdown } from '../../shared/answer-counts';
import {
  attendanceLabels,
  carpoolLabels,
  isAttending,
  isRideRequested,
} from '../../shared/answer-options';
import { validMonth } from '../../shared/jst';
import {
  getEventAttendanceExport,
  getMonthlyAttendance,
  getMonthlyReport,
  getSummary,
} from '../repositories/events';
import { failure, type Ctx } from '../security/http';
import { currentSession, sessionBindings } from '../security/session';
import { encodeCsv, type CsvRow } from '../services/csv';

type EventCsvType = (typeof eventCsvOptions)[number][0];
type MonthlyCsvType = (typeof monthlyCsvOptions)[number][0];

async function eventRows(
  db: D1Database,
  team: string,
  id: string,
  type: EventCsvType,
): Promise<{ date: string; rows: CsvRow[] } | null> {
  if (type === 'lunch-summary') {
    const summary = await getSummary(db, team, id);
    if (!summary) return null;
    return {
      date: summary.eventDate,
      rows: [
        ['弁当', '注文数'],
        ...(summary.lunch?.byType.map((count, i) => [i + 1, count]) ?? []),
      ],
    };
  }

  const report = await getEventAttendanceExport(db, team, id);
  if (!report) return null;
  const rows: CsvRow[] = [];
  if (type === 'attendance') {
    rows.push(['選手名', '学年', '出欠', '乗合', '弁当']);
    for (const row of report.participants) {
      const orders = report.lunchEnabled ? row.lunchOrders : [];
      rows.push([
        row.name,
        row.grade,
        attendanceLabels[row.attendance],
        report.carpoolEnabled && isAttending(row.attendance)
          ? carpoolLabels[row.carpool]
          : '—',
        orders.length > 1 || (orders[0]?.quantity ?? 0) > 1
          ? orders
              .map(
                ({ menuNumber, quantity }) => `${menuNumber}番 ${quantity}個`,
              )
              .join('・')
          : (orders[0]?.menuNumber ?? '不要'),
      ]);
    }
  } else if (type === 'carpool') {
    rows.push(['選手名', '学年', '乗合']);
    for (const row of report.participants) {
      if (
        report.carpoolEnabled &&
        isAttending(row.attendance) &&
        isRideRequested(row.carpool)
      )
        rows.push([row.name, row.grade, carpoolLabels[row.carpool]]);
    }
  } else {
    rows.push(['選手名', '学年', '弁当', '個数']);
    for (const row of report.participants) {
      if (report.lunchEnabled && isAttending(row.attendance))
        for (const { menuNumber, quantity } of row.lunchOrders)
          rows.push([row.name, row.grade, menuNumber, quantity]);
    }
  }
  return { date: report.date, rows };
}

async function monthlyRows(
  db: D1Database,
  team: string,
  month: string,
  type: MonthlyCsvType,
  now: number,
): Promise<CsvRow[]> {
  if (type === 'attendance') {
    const rows = await getMonthlyAttendance(db, team, month);
    return [
      ['開催日', '予定名', '選手名', '学年', '出欠'],
      ...rows.map((row) => [
        row.date,
        row.title,
        row.name,
        row.grade,
        attendanceLabels[row.attendance],
      ]),
    ];
  }

  const report = await getMonthlyReport(db, team, month, now, 'admin');
  return [
    [
      '選手名',
      '学年',
      '対象予定数',
      '出席',
      '欠席',
      '未回答',
      '出席率',
      '遅刻',
      '早退',
    ],
    ...report.members.map((row) => {
      const { present, late, early } = attendanceBreakdown(row);
      return [
        row.name,
        row.grade,
        row.total,
        present,
        row.absent,
        row.unanswered,
        row.attendanceRate === null
          ? null
          : `${Math.round(row.attendanceRate * 100)}%`,
        late,
        early,
      ];
    }),
  ];
}

export const reportExport =
  (clock: () => number, scope: 'event' | 'report') => async (c: Ctx) => {
    const actor = c.get('principal');
    const site = c.req.header('Sec-Fetch-Site');
    const origin = c.req.header('Origin');
    if (
      actor.role !== 'admin' ||
      c.req.raw.method !== 'GET' ||
      c.req.header(csvIntentHeader) !== '1' ||
      (site !== undefined && site !== 'same-origin') ||
      (origin !== undefined && origin !== new URL(c.req.url).origin)
    )
      return failure(c, 'FORBIDDEN');

    const types = c.req.queries('type');
    if (types?.length !== 1) return failure(c, 'INVALID_REQUEST');

    const { teamId } = actor;
    const db = c.env.DB;
    const now = clock();
    let entityId: string;
    let filename: string;
    let rows: CsvRow[];
    if (scope === 'event') {
      const option = eventCsvOptions.find(([type]) => type === types[0]);
      if (!option) return failure(c, 'INVALID_REQUEST');
      const id = c.req.param('id');
      if (!id) return failure(c, 'INVALID_REQUEST');
      const report = await eventRows(db, teamId, id, option[0]);
      if (!report) return failure(c, 'NOT_FOUND');
      entityId = id;
      filename = `event-${report.date}-${option[0]}.csv`;
      rows = report.rows;
    } else {
      const option = monthlyCsvOptions.find(([type]) => type === types[0]);
      const months = c.req.queries('month');
      if (!option || months?.length !== 1 || !validMonth(months[0])) {
        return failure(c, 'INVALID_REQUEST');
      }
      entityId = months[0];
      filename = `monthly-${entityId}-${option[0]}.csv`;
      rows = await monthlyRows(db, teamId, entityId, option[0], now);
    }
    const body = encodeCsv(rows);
    const auditTime = clock();
    const identity = sessionBindings(actor, auditTime);
    const visible =
      scope === 'event'
        ? 'EXISTS (SELECT 1 FROM events WHERE team_id=? AND id=? AND deleted_at IS NULL)'
        : '1';
    const visibility = scope === 'event' ? [teamId, entityId] : [];
    const [access, audit] = await db.batch<{ active: number; visible: number }>(
      [
        db
          .prepare(`SELECT ${currentSession} AS active,${visible} AS visible`)
          .bind(...identity, ...visibility),
        db
          .prepare(
            `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,after_json,created_at)
      SELECT ?,?,?,?,'export',?,?,json_object('type',?),? WHERE ${currentSession} AND ${visible}`,
          )
          .bind(
            crypto.randomUUID(),
            teamId,
            actor.loginId,
            actor.loginName,
            scope,
            entityId,
            types[0],
            new Date(auditTime).toISOString(),
            ...identity,
            ...visibility,
          ),
      ],
    );
    if (!access.results[0]?.active) return failure(c, 'UNAUTHORIZED');
    if (!access.results[0].visible) return failure(c, 'NOT_FOUND');
    if (audit.meta.changes !== 1)
      throw new Error('Export audit did not write one row.');
    return c.body(body, 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
  };
