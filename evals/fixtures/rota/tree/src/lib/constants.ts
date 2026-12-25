export const SESSION_COOKIE = "rota_session";

/** Browser sessions last thirty days from sign-in. */
export const SESSION_DAYS = 30;

/** Invitations can be accepted for a week. */
export const INVITE_DAYS = 7;

export const MINUTES_PER_DAY = 1440;

/** The longest single shift the editor accepts. */
export const MAX_SHIFT_MINUTES = 14 * 60;

/** Minimum break between the end of one shift and the start of the next. */
export const MIN_REST_MINUTES = 11 * 60;

export const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

export const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export const DEFAULT_POSITIONS = ["Floor", "Bar", "Barista", "Kitchen", "Chef", "Host"] as const;

export const VENUE_TIMEZONES = [
  "Australia/Sydney",
  "Australia/Melbourne",
  "Australia/Brisbane",
  "Australia/Adelaide",
  "Australia/Perth",
  "Australia/Hobart",
  "Australia/Darwin",
  "Pacific/Auckland",
] as const;

export const REGIONS = ["NSW", "VIC", "QLD", "SA", "WA", "TAS", "NT", "ACT", "NZ"] as const;
