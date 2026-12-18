import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  uniqueIndex,
  integer,
  primaryKey,
  sqliteTable,
  text,
  unique,
} from 'drizzle-orm/sqlite-core';
import { attendanceDetails, carpoolDetails } from '../../shared/answer-options';
import { notificationKinds } from '../../shared/notifications';

const timestamp = (name: string) =>
  text(name)
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`);
const teamId = () =>
  text('team_id')
    .notNull()
    .references(() => teams.id);
const flag = (name: string) =>
  integer(name, { mode: 'boolean' }).notNull().default(true);
export const attendanceValues = ['unanswered', 'present', 'absent'] as const;
export const carpoolValues = [
  'unanswered',
  'required',
  'not_required',
] as const;

export const teams = sqliteTable('teams', {
  id: text().primaryKey().notNull(),
  name: text().notNull(),
  sharedLoginDisabledAt: text('shared_login_disabled_at'),
  createdAt: text('created_at')
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
});
export const members = sqliteTable(
  'members',
  {
    id: text().primaryKey().notNull(),
    teamId: teamId(),
    lastName: text('last_name').notNull(),
    firstName: text('first_name').notNull(),
    furigana: text(),
    grade: integer().notNull(),
    groupName: text('group_name'),
    jerseyNumber: integer('jersey_number'),
    joinedAt: text('joined_at'),
    leftAt: text('left_at'),
    displayOrder: integer('display_order'),
    status: text({ enum: ['active', 'inactive', 'withdrawn', 'graduated'] })
      .notNull()
      .default('active'),
  },
  (t) => [
    unique('members_team_id').on(t.teamId, t.id),
    check(
      'members_grade',
      sql`typeof(${t.grade}) = 'integer' AND ${t.grade} BETWEEN 1 AND 6`,
    ),
    check(
      'members_status',
      sql`${t.status} IN ('active','inactive','withdrawn','graduated')`,
    ),
  ],
);
export const eventRecurrences = sqliteTable(
  'event_recurrences',
  {
    id: text().primaryKey().notNull(),
    teamId: teamId(),
    frequency: text({ enum: ['weekly', 'biweekly', 'monthly'] }).notNull(),
    weekdays: text({ mode: 'json' }).$type<number[]>().notNull(),
    startDate: text('start_date').notNull(),
    endDate: text('end_date').notNull(),
  },
  (t) => [
    check(
      'event_recurrences_frequency',
      sql`${t.frequency} IN ('weekly','biweekly','monthly')`,
    ),
    check('event_recurrences_dates', sql`${t.startDate} <= ${t.endDate}`),
  ],
);
export const events = sqliteTable(
  'events',
  {
    id: text().primaryKey().notNull(),
    teamId: teamId(),
    recurrenceId: text('recurrence_id').references(() => eventRecurrences.id),
    title: text().notNull(),
    eventType: text('event_type').notNull(),
    eventDate: text('event_date').notNull(),
    meetingTime: text('meeting_time'),
    startTime: text('start_time'),
    endTime: text('end_time'),
    location: text(),
    mapUrl: text('map_url'),
    opponent: text(),
    description: text(),
    responseDeadline: text('response_deadline'),
    carpoolEnabled: flag('carpool_enabled'),
    lunchEnabled: flag('lunch_enabled'),
    dutySurname: text('duty_surname'),
    lunchPhoto1Key: text('lunch_photo_1_key'),
    lunchPhoto2Key: text('lunch_photo_2_key'),
    lunchMenuCustom: integer('lunch_menu_custom', { mode: 'boolean' })
      .notNull()
      .default(false),
    targetType: text('target_type', {
      enum: ['all', 'grades', 'groups', 'members'],
    })
      .notNull()
      .default('all'),
    targetFilter: text('target_filter', { mode: 'json' }).$type<
      string[] | number[]
    >(),
    status: text({ enum: ['scheduled', 'cancelled'] })
      .notNull()
      .default('scheduled'),
    createdBy: text('created_by').notNull().default('seed'),
    createdAt: timestamp('created_at'),
    updatedAt: timestamp('updated_at'),
    deletedAt: text('deleted_at'),
  },
  (t) => [
    unique('events_team_id').on(t.teamId, t.id),
    index('events_team_date').on(t.teamId, t.eventDate),
    index('events_team_recurrence_date').on(
      t.teamId,
      t.recurrenceId,
      t.eventDate,
    ),
    index('events_team_deleted').on(t.teamId, t.deletedAt),
    index('events_scheduled_date')
      .on(t.eventDate)
      .where(sql`${t.status} = 'scheduled' AND ${t.deletedAt} IS NULL`),
    index('events_lunch_photo_1_ref')
      .on(t.lunchPhoto1Key)
      .where(sql`${t.lunchPhoto1Key} IS NOT NULL`),
    index('events_lunch_photo_2_ref')
      .on(t.lunchPhoto2Key)
      .where(sql`${t.lunchPhoto2Key} IS NOT NULL`),
    check(
      'events_date',
      sql`${t.eventDate} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'`,
    ),
    ...[t.meetingTime, t.startTime, t.endTime].map((c) =>
      check(`events_${c.name}`, sql`${c} GLOB '[0-9][0-9]:[0-9][0-9]'`),
    ),
    check(
      'events_deadline',
      sql`${t.responseDeadline} GLOB '????-??-??T??:??:??*Z' AND julianday(${t.responseDeadline}) IS NOT NULL OR ${t.responseDeadline} IS NULL`,
    ),
    check(
      'events_flags',
      sql`${t.carpoolEnabled} IN (0,1) AND ${t.lunchEnabled} IN (0,1)`,
    ),
    check('events_status', sql`${t.status} IN ('scheduled','cancelled')`),
    check(
      'events_target_type',
      sql`${t.targetType} IN ('all','grades','groups','members')`,
    ),
  ],
);
export const eventNotifications = sqliteTable(
  'event_notifications',
  {
    teamId: teamId(),
    eventId: text('event_id').notNull(),
    kind: text({ enum: notificationKinds }).notNull(),
    sourceKey: text('source_key').notNull(),
    createdAt: integer('created_at').notNull(),
    deadlineAt: integer('deadline_at'),
  },
  (t) => [
    primaryKey({ columns: [t.teamId, t.eventId, t.kind, t.sourceKey] }),
    foreignKey({
      columns: [t.teamId, t.eventId],
      foreignColumns: [events.teamId, events.id],
    }),
    index('notifications_team_created').on(t.teamId, t.createdAt),
    index('notifications_created_at').on(t.createdAt),
    check(
      'notifications_kind',
      sql`${t.kind} IN ('event_created','event_changed','event_cancelled','attendance_due','deadline_reached','carpool_due','lunch_confirmed')`,
    ),
  ],
);

export const eventDrivers = sqliteTable(
  'event_drivers',
  {
    id: text().primaryKey().notNull(),
    teamId: teamId(),
    eventId: text('event_id').notNull(),
    displayName: text('display_name').notNull(),
    seats: integer().notNull(),
    version: integer().notNull().default(1),
    cancelledAt: text('cancelled_at'),
  },
  (t) => [
    foreignKey({
      columns: [t.teamId, t.eventId],
      foreignColumns: [events.teamId, events.id],
    }),
    index('event_drivers_event').on(t.teamId, t.eventId, t.cancelledAt),
    check(
      'event_drivers_name',
      sql`length(trim(${t.displayName})) BETWEEN 1 AND 60`,
    ),
    check(
      'event_drivers_seats',
      sql`typeof(${t.seats}) = 'integer' AND ${t.seats} BETWEEN 1 AND 9007199254740991`,
    ),
    check(
      'event_drivers_version',
      sql`typeof(${t.version}) = 'integer' AND ${t.version} BETWEEN 1 AND 9007199254740991`,
    ),
  ],
);
export const eventCarpoolPlans = sqliteTable(
  'event_carpool_plans',
  {
    teamId: teamId(),
    eventId: text('event_id').notNull(),
    input: text(),
  },
  (t) => [
    primaryKey({ columns: [t.teamId, t.eventId] }),
    foreignKey({
      columns: [t.teamId, t.eventId],
      foreignColumns: [events.teamId, events.id],
    }),
  ],
);

export const eventParticipants = sqliteTable(
  'event_participants',
  {
    teamId: teamId(),
    eventId: text('event_id').notNull(),
    memberId: text('member_id').notNull(),
    attendance: text({ enum: attendanceValues })
      .notNull()
      .default('unanswered'),
    attendanceDetail: text('attendance_detail', { enum: attendanceDetails }),
    carpool: text({ enum: carpoolValues }).notNull().default('unanswered'),
    carpoolDetail: text('carpool_detail', { enum: carpoolDetails }),
    lunchType: integer('lunch_type').notNull().default(0),
    lunchQuantity: integer('lunch_quantity'),
    lunchOrders: text('lunch_orders'),
    remarks: text('remarks'),
    version: integer().notNull().default(1),
    excludedAt: text('excluded_at'),
    updatedByName: text('updated_by_name'),
    updatedByRole: text('updated_by_role', { enum: ['admin', 'general'] }),
    updatedAt: text('updated_at'),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.memberId] }),
    foreignKey({
      columns: [t.teamId, t.eventId],
      foreignColumns: [events.teamId, events.id],
    }),
    foreignKey({
      columns: [t.teamId, t.memberId],
      foreignColumns: [members.teamId, members.id],
    }),
    index('participants_attendance').on(t.teamId, t.eventId, t.attendance),
    index('participants_carpool').on(t.teamId, t.eventId, t.carpool),
    index('participants_lunch').on(t.teamId, t.eventId, t.lunchType),
    index('participants_member').on(t.teamId, t.memberId),
    check(
      'participants_attendance_check',
      sql`${t.attendance} IN ('unanswered','present','absent')`,
    ),
    check(
      'participants_attendance_detail',
      sql`${t.attendanceDetail} IS NULL OR (${t.attendance} = 'present' AND ${t.attendanceDetail} IN ('late','early'))`,
    ),
    check(
      'participants_carpool_check',
      sql`${t.carpool} IN ('unanswered','required','not_required')`,
    ),
    check(
      'participants_carpool_detail',
      sql`${t.carpoolDetail} IS NULL OR (${t.carpool} = 'required' AND ${t.carpoolDetail} IN ('outbound','return','round_trip'))`,
    ),
    check(
      'participants_lunch_check',
      sql`typeof(${t.lunchType}) = 'integer' AND ${t.lunchType} BETWEEN 0 AND 7`,
    ),
    check(
      'participants_lunch_quantity',
      sql`${t.lunchQuantity} IS NULL OR (typeof(${t.lunchQuantity}) = 'integer' AND ${t.lunchQuantity} BETWEEN 1 AND 10)`,
    ),
    check(
      'participants_version',
      sql`typeof(${t.version}) = 'integer' AND ${t.version} BETWEEN 1 AND 9007199254740991`,
    ),
    // Match the canonical first item so an older scalar writer cannot change its projection.
    check(
      'participants_mixed_lunch_projection',
      sql`${t.lunchOrders} IS NULL OR (${t.attendance} = 'present' AND ${t.lunchQuantity} IS NOT NULL AND ${t.lunchOrders} GLOB ('[[]' || '{"menuNumber":' || ${t.lunchType} || ',"quantity":' || ${t.lunchQuantity} || '},*]'))`,
    ),
    check('participants_role', sql`${t.updatedByRole} IN ('admin','general')`),
    check(
      'participants_initial_options',
      sql`${t.attendance} = 'present' OR (${t.carpool} = 'unanswered' AND ${t.lunchType} = 0)`,
    ),
  ],
);
export const lunchMenus = sqliteTable(
  'lunch_menus',
  {
    teamId: teamId(),
    menuNumber: integer('menu_number').notNull(),
    name: text(),
    priceYen: integer('price_yen'),
    description: text(),
    imageKey: text('image_key'),
    enabled: integer({ mode: 'boolean' }).notNull().default(true),
  },
  (t) => [
    primaryKey({ columns: [t.teamId, t.menuNumber] }),
    index('lunch_menus_image_ref')
      .on(t.imageKey)
      .where(sql`${t.imageKey} IS NOT NULL`),
    check(
      'lunch_menus_number',
      sql`typeof(${t.menuNumber}) = 'integer' AND ${t.menuNumber} BETWEEN 1 AND 5`,
    ),
  ],
);
export const eventLunchMenus = sqliteTable(
  'event_lunch_menus',
  {
    teamId: teamId(),
    eventId: text('event_id').notNull(),
    menuNumber: integer('menu_number').notNull(),
    name: text(),
    priceYen: integer('price_yen'),
    description: text(),
    imageKey: text('image_key'),
    enabled: integer({ mode: 'boolean' }).notNull().default(true),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.menuNumber] }),
    index('event_lunch_menus_image_ref')
      .on(t.imageKey)
      .where(sql`${t.imageKey} IS NOT NULL`),
    foreignKey({
      columns: [t.teamId, t.eventId],
      foreignColumns: [events.teamId, events.id],
    }),
    check(
      'event_lunch_menus_number',
      sql`typeof(${t.menuNumber}) = 'integer' AND ${t.menuNumber} BETWEEN 1 AND 7`,
    ),
  ],
);

export const teamLogins = sqliteTable(
  'team_logins',
  {
    id: text().primaryKey().notNull(),
    teamId: teamId(),
    role: text({ enum: ['admin', 'general'] }).notNull(),
    loginName: text('login_name').notNull(),
    passwordHash: text('password_hash').notNull(),
    salt: text().notNull(),
    iterations: integer().notNull(),
  },
  (t) => [
    unique('team_logins_login_name').on(t.loginName),
    unique('team_logins_team_role').on(t.teamId, t.role),
    unique('team_logins_team_id').on(t.teamId, t.id),
    check('team_logins_role', sql`${t.role} IN ('admin','general')`),
    check(
      'team_logins_iterations',
      sql`typeof(${t.iterations}) = 'integer' AND ${t.iterations} BETWEEN 1 AND 9007199254740991`,
    ),
  ],
);

export const personalAccounts = sqliteTable('personal_accounts', {
  id: text().primaryKey().notNull(),
  loginName: text('login_name').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  salt: text().notNull(),
  iterations: integer().notNull(),
});

export const accountTeamMemberships = sqliteTable(
  'account_team_memberships',
  {
    accountId: text('account_id')
      .notNull()
      .references(() => personalAccounts.id),
    teamId: teamId(),
    loginId: text('login_id').notNull(),
    revision: text().notNull().default(''),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.teamId] }),
    foreignKey({
      columns: [t.teamId, t.loginId],
      foreignColumns: [teamLogins.teamId, teamLogins.id],
    }),
    index('account_team_memberships_team').on(t.teamId, t.accountId),
  ],
);

export const teamOwners = sqliteTable(
  'team_owners',
  {
    teamId: text('team_id').primaryKey().notNull(),
    accountId: text('account_id').notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.accountId, t.teamId],
      foreignColumns: [
        accountTeamMemberships.accountId,
        accountTeamMemberships.teamId,
      ],
    }),
  ],
);

export const teamInvites = sqliteTable(
  'team_invites',
  {
    tokenHash: text('token_hash').primaryKey().notNull(),
    teamId: teamId(),
    expiresAt: integer('expires_at').notNull(),
  },
  (t) => [index('team_invites_expiry').on(t.expiresAt)],
);

export const sessions = sqliteTable(
  'sessions',
  {
    idHash: text('id_hash').primaryKey().notNull(),
    loginId: text('login_id')
      .notNull()
      .references(() => teamLogins.id),
    lastUsedAt: timestamp('last_used_at'),
    accountId: text('account_id').references(() => personalAccounts.id),
  },
  (t) => [
    index('sessions_login').on(t.loginId),
    index('sessions_last_used_at').on(t.lastUsedAt),
    index('sessions_account_login').on(t.accountId, t.loginId),
  ],
);

export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: text().primaryKey().notNull(),
    teamId: text('team_id').notNull(),
    loginId: text('login_id').notNull(),
    operatorName: text('operator_name'),
    action: text().notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    beforeJson: text('before_json', { mode: 'json' }),
    afterJson: text('after_json', { mode: 'json' }),
    createdAt: timestamp('created_at'),
    operationKey: text('operation_key'),
  },
  (t) => [
    foreignKey({
      columns: [t.teamId, t.loginId],
      foreignColumns: [teamLogins.teamId, teamLogins.id],
    }),
    uniqueIndex('audit_logs_operation_key').on(
      t.teamId,
      t.loginId,
      t.operationKey,
    ),
    index('audit_logs_team_created').on(t.teamId, t.createdAt),
    index('audit_logs_team_entity').on(t.teamId, t.entityType, t.entityId),
  ],
);

export const authFailures = sqliteTable(
  'auth_failures',
  {
    key: text().primaryKey().notNull(),
    failures: integer().notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (t) => [
    check('auth_failures_count', sql`${t.failures} BETWEEN 1 AND 5`),
    index('auth_failures_expiry').on(t.expiresAt),
  ],
);

export const teamCreationLimits = sqliteTable(
  'team_creation_limits',
  {
    key: text().primaryKey().notNull(),
    attempts: integer().notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (t) => [
    check('team_creation_attempts', sql`${t.attempts} BETWEEN 1 AND 5`),
    index('team_creation_expiry').on(t.expiresAt),
  ],
);

export const teamSettings = sqliteTable(
  'team_settings',
  {
    teamId: teamId().primaryKey(),
    memberNameDisplay: text('member_name_display', {
      enum: ['full_name', 'last_name'],
    })
      .notNull()
      .default('full_name'),
  },
  (t) => [
    check(
      'team_settings_member_name_display',
      sql`${t.memberNameDisplay} IN ('full_name','last_name')`,
    ),
  ],
);

export const lunchImageAuditState = sqliteTable(
  'lunch_image_audit_state',
  {
    id: integer().primaryKey().notNull(),
    lastKey: text('last_key'),
    scheduledAt: integer('scheduled_at').notNull(),
  },
  (t) => [check('lunch_image_audit_single_cursor', sql`${t.id} = 1`)],
);

export const lunchImageGc = sqliteTable('lunch_image_gc', {
  imageKey: text('image_key').primaryKey().notNull(),
  orphanedAt: integer('orphaned_at').notNull(),
  retiredAt: integer('retired_at'),
});
