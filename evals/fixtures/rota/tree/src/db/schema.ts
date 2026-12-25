import { relations, sql } from "drizzle-orm";
import {
  boolean,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const memberRole = pgEnum("member_role", ["owner", "manager", "staff"]);

export const employmentType = pgEnum("employment_type", [
  "full_time",
  "part_time",
  "casual",
]);

export const awardCode = pgEnum("award_code", [
  "hospitality",
  "restaurant",
  "fast_food",
  "none",
]);

export const payPeriod = pgEnum("pay_period", ["weekly", "fortnightly"]);

export const rotaStatus = pgEnum("rota_status", ["draft", "published"]);

export const swapStatus = pgEnum("swap_status", [
  "open",
  "accepted",
  "approved",
  "declined",
  "cancelled",
  "expired",
]);

export const availabilityKind = pgEnum("availability_kind", [
  "available",
  "preferred",
  "unavailable",
]);

export const timeOffStatus = pgEnum("time_off_status", [
  "pending",
  "approved",
  "declined",
]);

export const timesheetStatus = pgEnum("timesheet_status", [
  "open",
  "submitted",
  "approved",
  "rejected",
]);

export const timesheetSource = pgEnum("timesheet_source", [
  "clock",
  "rota",
  "manual",
]);

export const notificationKind = pgEnum("notification_kind", [
  "rota_published",
  "shift_changed",
  "swap_requested",
  "swap_decided",
  "time_off_decided",
  "timesheet_approved",
  "timesheet_rejected",
]);

// ---------------------------------------------------------------------------
// People and sign-in
// ---------------------------------------------------------------------------

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    phone: text("phone"),
    passwordHash: text("password_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    emailIdx: uniqueIndex("users_email_idx").on(sql`lower(${table.email})`),
  }),
);

/** Browser sessions. The cookie holds the token; the row holds its hash. */
export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tokenIdx: uniqueIndex("sessions_token_hash_idx").on(table.tokenHash),
    userIdx: index("sessions_user_idx").on(table.userId),
  }),
);

/** Bearer tokens issued to the mobile app, one per signed-in device. */
export const apiTokens = pgTable(
  "api_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    deviceName: text("device_name"),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tokenIdx: uniqueIndex("api_tokens_token_hash_idx").on(table.tokenHash),
  }),
);

// ---------------------------------------------------------------------------
// Venues and who works there
// ---------------------------------------------------------------------------

export const venues = pgTable("venues", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  /** IANA zone, e.g. "Australia/Sydney". */
  timezone: text("timezone").notNull(),
  /** State or region code, used to pick the public holiday calendar. */
  region: text("region").notNull().default("NSW"),
  award: awardCode("award").notNull().default("hospitality"),
  /** 0 is Sunday, 1 is Monday. */
  weekStartsOn: integer("week_starts_on").notNull().default(1),
  payPeriod: payPeriod("pay_period").notNull().default("weekly"),
  /** A date on which a pay period starts; later periods are counted from it. */
  payPeriodAnchor: date("pay_period_anchor").notNull(),
  accountantEmail: text("accountant_email"),
  /** How long before a shift the reminder email goes out. */
  reminderHours: integer("reminder_hours").notNull().default(24),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const venueMembers = pgTable(
  "venue_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: memberRole("role").notNull().default("staff"),
    /** Job title shown on the rota: "Barista", "Chef", "Floor". */
    position: text("position").notNull().default("Floor"),
    employmentType: employmentType("employment_type").notNull().default("casual"),
    /** Base hourly rate in cents, before any loading or penalty. */
    hourlyRate: integer("hourly_rate").notNull().default(0),
    /** Contracted hours per week for full-time and part-time staff. */
    contractedHours: integer("contracted_hours"),
    active: boolean("active").notNull().default(true),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    venueUserIdx: uniqueIndex("venue_members_venue_user_idx").on(table.venueId, table.userId),
    userIdx: index("venue_members_user_idx").on(table.userId),
  }),
);

export const invites = pgTable(
  "invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    name: text("name").notNull(),
    role: memberRole("role").notNull().default("staff"),
    position: text("position").notNull().default("Floor"),
    employmentType: employmentType("employment_type").notNull().default("casual"),
    hourlyRate: integer("hourly_rate").notNull().default(0),
    tokenHash: text("token_hash").notNull(),
    invitedBy: uuid("invited_by")
      .notNull()
      .references(() => users.id),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tokenIdx: uniqueIndex("invites_token_hash_idx").on(table.tokenHash),
    venueIdx: index("invites_venue_idx").on(table.venueId),
  }),
);

export const publicHolidays = pgTable(
  "public_holidays",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    name: text("name").notNull(),
  },
  (table) => ({
    venueDateIdx: uniqueIndex("public_holidays_venue_date_idx").on(table.venueId, table.date),
  }),
);

// ---------------------------------------------------------------------------
// The rota
// ---------------------------------------------------------------------------

/** One row per venue per week once the week has been opened in the editor. */
export const rotaWeeks = pgTable(
  "rota_weeks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id, { onDelete: "cascade" }),
    /** The venue-local date the week starts on. */
    weekStart: date("week_start").notNull(),
    status: rotaStatus("status").notNull().default("draft"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    publishedBy: uuid("published_by").references(() => users.id),
  },
  (table) => ({
    venueWeekIdx: uniqueIndex("rota_weeks_venue_week_idx").on(table.venueId, table.weekStart),
  }),
);

export const shifts = pgTable(
  "shifts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id, { onDelete: "cascade" }),
    /** Null for an open shift that nobody has been given yet. */
    memberId: uuid("member_id").references(() => venueMembers.id, { onDelete: "set null" }),
    /** Venue-local calendar date the shift starts on. */
    date: date("date").notNull(),
    /** Minutes from local midnight. */
    startMinutes: integer("start_minutes").notNull(),
    /** Minutes from local midnight of the start date; past 1440 is the next day. */
    endMinutes: integer("end_minutes").notNull(),
    breakMinutes: integer("break_minutes").notNull().default(0),
    position: text("position").notNull(),
    note: text("note"),
    status: rotaStatus("status").notNull().default("draft"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    venueDateIdx: index("shifts_venue_date_idx").on(table.venueId, table.date),
    memberDateIdx: index("shifts_member_date_idx").on(table.memberId, table.date),
  }),
);

export const swapRequests = pgTable(
  "swap_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id, { onDelete: "cascade" }),
    shiftId: uuid("shift_id")
      .notNull()
      .references(() => shifts.id, { onDelete: "cascade" }),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => venueMembers.id, { onDelete: "cascade" }),
    /** Set when the request is offered to one colleague rather than everyone. */
    offeredTo: uuid("offered_to").references(() => venueMembers.id, { onDelete: "set null" }),
    acceptedBy: uuid("accepted_by").references(() => venueMembers.id, { onDelete: "set null" }),
    status: swapStatus("status").notNull().default("open"),
    note: text("note"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    venueStatusIdx: index("swap_requests_venue_status_idx").on(table.venueId, table.status),
    shiftIdx: index("swap_requests_shift_idx").on(table.shiftId),
  }),
);

// ---------------------------------------------------------------------------
// Availability and leave
// ---------------------------------------------------------------------------

/** A recurring weekly window: "unavailable Tuesdays 09:00 to 15:00". */
export const availability = pgTable(
  "availability",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => venueMembers.id, { onDelete: "cascade" }),
    /** 0 is Sunday. */
    weekday: integer("weekday").notNull(),
    startMinutes: integer("start_minutes").notNull(),
    endMinutes: integer("end_minutes").notNull(),
    kind: availabilityKind("kind").notNull().default("unavailable"),
  },
  (table) => ({
    memberIdx: index("availability_member_idx").on(table.memberId, table.weekday),
  }),
);

export const timeOffRequests = pgTable(
  "time_off_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => venueMembers.id, { onDelete: "cascade" }),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    reason: text("reason"),
    status: timeOffStatus("status").notNull().default("pending"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    venueStatusIdx: index("time_off_venue_status_idx").on(table.venueId, table.status),
    memberIdx: index("time_off_member_idx").on(table.memberId, table.startDate),
  }),
);

// ---------------------------------------------------------------------------
// Timesheets and payroll
// ---------------------------------------------------------------------------

export const timesheets = pgTable(
  "timesheets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => venueMembers.id, { onDelete: "cascade" }),
    /** The rota shift this entry was worked against, when there was one. */
    shiftId: uuid("shift_id").references(() => shifts.id, { onDelete: "set null" }),
    clockIn: timestamp("clock_in", { withTimezone: true }).notNull(),
    /** Null while the person is still clocked in. */
    clockOut: timestamp("clock_out", { withTimezone: true }),
    breakMinutes: integer("break_minutes").notNull().default(0),
    status: timesheetStatus("status").notNull().default("open"),
    source: timesheetSource("source").notNull().default("clock"),
    note: text("note"),
    approvedBy: uuid("approved_by").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    rejectedReason: text("rejected_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    venueClockInIdx: index("timesheets_venue_clock_in_idx").on(table.venueId, table.clockIn),
    memberClockInIdx: index("timesheets_member_clock_in_idx").on(table.memberId, table.clockIn),
    shiftIdx: index("timesheets_shift_idx").on(table.shiftId),
  }),
);

/** A record that an export was produced for a pay period, and where it went. */
export const payrollExports = pgTable(
  "payroll_exports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id, { onDelete: "cascade" }),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    sentTo: text("sent_to"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    venuePeriodIdx: index("payroll_exports_venue_period_idx").on(table.venueId, table.periodStart),
  }),
);

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    venueId: uuid("venue_id").references(() => venues.id, { onDelete: "cascade" }),
    kind: notificationKind("kind").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    /** Path within the app that the notification links to. */
    href: text("href"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    userCreatedIdx: index("notifications_user_created_idx").on(table.userId, table.createdAt),
  }),
);

// ---------------------------------------------------------------------------
// Relations
// ---------------------------------------------------------------------------

export const usersRelations = relations(users, ({ many }) => ({
  memberships: many(venueMembers),
  sessions: many(sessions),
  apiTokens: many(apiTokens),
  notifications: many(notifications),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, { fields: [sessions.userId], references: [users.id] }),
}));

export const apiTokensRelations = relations(apiTokens, ({ one }) => ({
  user: one(users, { fields: [apiTokens.userId], references: [users.id] }),
}));

export const venuesRelations = relations(venues, ({ many }) => ({
  members: many(venueMembers),
  shifts: many(shifts),
  rotaWeeks: many(rotaWeeks),
  publicHolidays: many(publicHolidays),
  invites: many(invites),
}));

export const venueMembersRelations = relations(venueMembers, ({ one, many }) => ({
  venue: one(venues, { fields: [venueMembers.venueId], references: [venues.id] }),
  user: one(users, { fields: [venueMembers.userId], references: [users.id] }),
  shifts: many(shifts),
  availability: many(availability),
  timeOffRequests: many(timeOffRequests),
  timesheets: many(timesheets),
}));

export const invitesRelations = relations(invites, ({ one }) => ({
  venue: one(venues, { fields: [invites.venueId], references: [venues.id] }),
  inviter: one(users, { fields: [invites.invitedBy], references: [users.id] }),
}));

export const publicHolidaysRelations = relations(publicHolidays, ({ one }) => ({
  venue: one(venues, { fields: [publicHolidays.venueId], references: [venues.id] }),
}));

export const rotaWeeksRelations = relations(rotaWeeks, ({ one }) => ({
  venue: one(venues, { fields: [rotaWeeks.venueId], references: [venues.id] }),
}));

export const shiftsRelations = relations(shifts, ({ one, many }) => ({
  venue: one(venues, { fields: [shifts.venueId], references: [venues.id] }),
  member: one(venueMembers, { fields: [shifts.memberId], references: [venueMembers.id] }),
  swapRequests: many(swapRequests),
  timesheets: many(timesheets),
}));

export const swapRequestsRelations = relations(swapRequests, ({ one }) => ({
  venue: one(venues, { fields: [swapRequests.venueId], references: [venues.id] }),
  shift: one(shifts, { fields: [swapRequests.shiftId], references: [shifts.id] }),
  requester: one(venueMembers, {
    fields: [swapRequests.requestedBy],
    references: [venueMembers.id],
    relationName: "swap_requester",
  }),
  acceptor: one(venueMembers, {
    fields: [swapRequests.acceptedBy],
    references: [venueMembers.id],
    relationName: "swap_acceptor",
  }),
}));

export const availabilityRelations = relations(availability, ({ one }) => ({
  member: one(venueMembers, { fields: [availability.memberId], references: [venueMembers.id] }),
}));

export const timeOffRequestsRelations = relations(timeOffRequests, ({ one }) => ({
  member: one(venueMembers, { fields: [timeOffRequests.memberId], references: [venueMembers.id] }),
}));

export const timesheetsRelations = relations(timesheets, ({ one }) => ({
  venue: one(venues, { fields: [timesheets.venueId], references: [venues.id] }),
  member: one(venueMembers, { fields: [timesheets.memberId], references: [venueMembers.id] }),
  shift: one(shifts, { fields: [timesheets.shiftId], references: [shifts.id] }),
}));

export const payrollExportsRelations = relations(payrollExports, ({ one }) => ({
  venue: one(venues, { fields: [payrollExports.venueId], references: [venues.id] }),
  creator: one(users, { fields: [payrollExports.createdBy], references: [users.id] }),
}));

export const notificationsRelations = relations(notifications, ({ one }) => ({
  user: one(users, { fields: [notifications.userId], references: [users.id] }),
}));

// ---------------------------------------------------------------------------
// Row types
// ---------------------------------------------------------------------------

export type User = typeof users.$inferSelect;
export type Venue = typeof venues.$inferSelect;
export type NewVenue = typeof venues.$inferInsert;
export type VenueMember = typeof venueMembers.$inferSelect;
export type Invite = typeof invites.$inferSelect;
export type PublicHoliday = typeof publicHolidays.$inferSelect;
export type RotaWeek = typeof rotaWeeks.$inferSelect;
export type Shift = typeof shifts.$inferSelect;
export type NewShift = typeof shifts.$inferInsert;
export type SwapRequest = typeof swapRequests.$inferSelect;
export type Availability = typeof availability.$inferSelect;
export type TimeOffRequest = typeof timeOffRequests.$inferSelect;
export type Timesheet = typeof timesheets.$inferSelect;
export type PayrollExport = typeof payrollExports.$inferSelect;
export type Notification = typeof notifications.$inferSelect;

export type MemberRole = (typeof memberRole.enumValues)[number];
export type EmploymentType = (typeof employmentType.enumValues)[number];
export type AwardCode = (typeof awardCode.enumValues)[number];
export type PayPeriod = (typeof payPeriod.enumValues)[number];
export type RotaStatus = (typeof rotaStatus.enumValues)[number];
export type SwapStatus = (typeof swapStatus.enumValues)[number];
export type AvailabilityKind = (typeof availabilityKind.enumValues)[number];
export type TimeOffStatus = (typeof timeOffStatus.enumValues)[number];
export type TimesheetStatus = (typeof timesheetStatus.enumValues)[number];
export type NotificationKind = (typeof notificationKind.enumValues)[number];
