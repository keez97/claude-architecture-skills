import { formatDate, formatDuration, formatSpan, formatWeekRange } from "../format";
import { formatMoney } from "../money";
import type { MailMessage } from "./client";

type Draft = Pick<MailMessage, "subject" | "text" | "tag">;

interface ShiftLine {
  date: string;
  startMinutes: number;
  endMinutes: number;
  position: string;
}

function shiftLine(shift: ShiftLine): string {
  return `  ${formatDate(shift.date)}  ${formatSpan(shift.startMinutes, shift.endMinutes)}  ${shift.position}`;
}

function signOff(venueName: string): string {
  return `\n\n${venueName}\nSent by Rota`;
}

export function rotaPublishedEmail(input: {
  name: string;
  venueName: string;
  weekStart: string;
  shifts: ShiftLine[];
  url: string;
}): Draft {
  const lines =
    input.shifts.length > 0
      ? input.shifts.map(shiftLine).join("\n")
      : "  You have no shifts this week.";
  return {
    tag: "rota-published",
    subject: `${input.venueName}: rota for ${formatWeekRange(input.weekStart)}`,
    text:
      `Hi ${input.name},\n\n` +
      `The rota for ${formatWeekRange(input.weekStart)} is out. Your shifts:\n\n` +
      `${lines}\n\n` +
      `See the whole week: ${input.url}` +
      signOff(input.venueName),
  };
}

export function shiftReminderEmail(input: {
  name: string;
  venueName: string;
  shift: ShiftLine;
  startsAt: string;
}): Draft {
  return {
    tag: "reminder",
    subject: `Shift reminder: ${input.startsAt}`,
    text:
      `Hi ${input.name},\n\n` +
      `A reminder that you are working at ${input.venueName}:\n\n` +
      `${shiftLine(input.shift)}\n\n` +
      `If you cannot make it, ask for a swap in the app or call your manager.` +
      signOff(input.venueName),
  };
}

export function timesheetsApprovedEmail(input: {
  name: string;
  venueName: string;
  periodLabel: string;
  workedMinutes: number;
  grossCents: number;
  entries: number;
}): Draft {
  return {
    tag: "timesheets-approved",
    subject: `${input.venueName}: your hours for ${input.periodLabel} are approved`,
    text:
      `Hi ${input.name},\n\n` +
      `Your manager has approved ${input.entries} timesheet ${input.entries === 1 ? "entry" : "entries"} ` +
      `for ${input.periodLabel}.\n\n` +
      `  Hours worked: ${formatDuration(input.workedMinutes)}\n` +
      `  Gross pay:    ${formatMoney(input.grossCents)}\n\n` +
      `Gross pay is before tax and super. Talk to your manager if the hours look different from what you worked.` +
      signOff(input.venueName),
  };
}

export function timesheetRejectedEmail(input: {
  name: string;
  venueName: string;
  date: string;
  reason: string;
}): Draft {
  return {
    tag: "timesheet-rejected",
    subject: `${input.venueName}: a timesheet entry needs another look`,
    text:
      `Hi ${input.name},\n\n` +
      `Your timesheet entry for ${formatDate(input.date)} was sent back:\n\n` +
      `  ${input.reason}\n\n` +
      `Open the app to correct it and submit it again.` +
      signOff(input.venueName),
  };
}

export function swapRequestedEmail(input: {
  name: string;
  requesterName: string;
  venueName: string;
  shift: ShiftLine;
  url: string;
}): Draft {
  return {
    tag: "swap-requested",
    subject: `${input.requesterName} is looking for cover`,
    text:
      `Hi ${input.name},\n\n` +
      `${input.requesterName} would like someone to take this shift:\n\n` +
      `${shiftLine(input.shift)}\n\n` +
      `Take it here: ${input.url}` +
      signOff(input.venueName),
  };
}

export function swapDecidedEmail(input: {
  name: string;
  venueName: string;
  shift: ShiftLine;
  approved: boolean;
}): Draft {
  return {
    tag: "swap-decided",
    subject: input.approved ? "Your shift swap was approved" : "Your shift swap was declined",
    text:
      `Hi ${input.name},\n\n` +
      (input.approved
        ? `The swap for this shift has been approved and the rota is updated:\n\n`
        : `The swap for this shift was declined, so the rota stays as it was:\n\n`) +
      `${shiftLine(input.shift)}` +
      signOff(input.venueName),
  };
}

export function timeOffDecidedEmail(input: {
  name: string;
  venueName: string;
  startDate: string;
  endDate: string;
  approved: boolean;
}): Draft {
  const range =
    input.startDate === input.endDate
      ? formatDate(input.startDate)
      : `${formatDate(input.startDate)} to ${formatDate(input.endDate)}`;
  return {
    tag: "time-off-decided",
    subject: input.approved ? `Time off approved: ${range}` : `Time off declined: ${range}`,
    text:
      `Hi ${input.name},\n\n` +
      `Your request for time off (${range}) has been ${input.approved ? "approved" : "declined"}.` +
      signOff(input.venueName),
  };
}

export function inviteEmail(input: {
  name: string;
  venueName: string;
  inviterName: string;
  url: string;
  days: number;
}): Draft {
  return {
    tag: "invite",
    subject: `${input.inviterName} added you to ${input.venueName} on Rota`,
    text:
      `Hi ${input.name},\n\n` +
      `${input.inviterName} has added you to the team at ${input.venueName}. ` +
      `Rota is where you will see your shifts, set your availability and clock in.\n\n` +
      `Set your password to get started: ${input.url}\n\n` +
      `The link works for ${input.days} days.` +
      signOff(input.venueName),
  };
}

export function payrollExportEmail(input: {
  venueName: string;
  periodLabel: string;
  senderName: string;
  staffCount: number;
  totalMinutes: number;
  totalGrossCents: number;
}): Draft {
  return {
    tag: "payroll-export",
    subject: `${input.venueName}: payroll for ${input.periodLabel}`,
    text:
      `Hello,\n\n` +
      `Attached is the payroll export for ${input.venueName}, ${input.periodLabel}, ` +
      `sent by ${input.senderName}.\n\n` +
      `  Staff:       ${input.staffCount}\n` +
      `  Total hours: ${formatDuration(input.totalMinutes)}\n` +
      `  Total gross: ${formatMoney(input.totalGrossCents)}\n\n` +
      `Reply to this email to reach ${input.senderName}.` +
      signOff(input.venueName),
  };
}
