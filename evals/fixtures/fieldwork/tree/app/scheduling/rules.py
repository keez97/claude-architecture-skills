"""Scheduling rules.

Everything that decides whether a crew member can attend a job at a given time
lives here: working hours, public holidays by region, time off, travel between
sites, skills and certificates, the customer's availability, and the scoring
used to rank free slots.

The module is pure: it works on the plain dataclasses defined below and never
touches the database. `scheduling/service.py` loads the data, builds these
objects and calls `check_assignment` or `find_slots`.

Times are naive datetimes in the business's local time.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from functools import lru_cache

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

SLOT_MINUTES = 15
MIN_JOB_MINUTES = 15
MAX_JOB_MINUTES = 12 * 60

# The gap that must be left between two bookings even when they are next door.
MIN_BUFFER_MINUTES = 10

# Working Time Regulations: 11 hours' rest between working days.
MIN_REST_HOURS = 11

# How far past the end of the shift each priority may run.
OVERRUN_ALLOWANCE_MINUTES = {"normal": 0, "urgent": 30, "emergency": 120}

# Extra minutes over the daily maximum each priority may use.
DAILY_OVERTIME_MINUTES = {"normal": 0, "urgent": 30, "emergency": 120}

# Emergency work may be booked outside the shift for crew who take emergency
# calls, but never beyond these hours.
EMERGENCY_EARLIEST = time(6, 0)
EMERGENCY_LATEST = time(22, 0)

# Normal jobs need this much notice so the crew member sees the message.
MIN_NOTICE_MINUTES = {"normal": 120, "urgent": 30, "emergency": 0}

# A lunch break is protected on days longer than this.
LUNCH_REQUIRED_AFTER_MINUTES = 6 * 60
LUNCH_WINDOW = (time(11, 30), time(14, 0))

PRIORITIES = ("normal", "urgent", "emergency")


# ---------------------------------------------------------------------------
# Time windows
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class TimeWindow:
    start: datetime
    end: datetime

    def __post_init__(self):
        if self.end <= self.start:
            raise ValueError("a time window must end after it starts")

    @property
    def minutes(self) -> int:
        return int((self.end - self.start).total_seconds() // 60)

    @property
    def day(self) -> date:
        return self.start.date()

    def overlaps(self, other: TimeWindow) -> bool:
        return self.start < other.end and other.start < self.end

    def contains(self, other: TimeWindow) -> bool:
        return self.start <= other.start and other.end <= self.end

    def gap_to(self, other: TimeWindow) -> int:
        """Minutes between the end of this window and the start of `other`."""
        return int((other.start - self.end).total_seconds() // 60)

    def shifted(self, minutes: int) -> TimeWindow:
        delta = timedelta(minutes=minutes)
        return TimeWindow(self.start + delta, self.end + delta)


def window_from(start: datetime, minutes: int) -> TimeWindow:
    return TimeWindow(start, start + timedelta(minutes=minutes))


def parse_clock(text: str) -> time:
    """Parse 'HH:MM' into a time."""
    hours, _, minutes = text.partition(":")
    return time(int(hours), int(minutes or 0))


def at(day: date, clock: time) -> datetime:
    return datetime.combine(day, clock)


def round_up_to_slot(moment: datetime) -> datetime:
    """Round a datetime up to the next slot boundary."""
    moment = moment.replace(second=0, microsecond=0)
    remainder = moment.minute % SLOT_MINUTES
    if remainder:
        moment += timedelta(minutes=SLOT_MINUTES - remainder)
    return moment


def daterange(start: date, days: int) -> Iterable[date]:
    for offset in range(days):
        yield start + timedelta(days=offset)


# ---------------------------------------------------------------------------
# Regional public holidays
# ---------------------------------------------------------------------------

MONDAY, TUESDAY, WEDNESDAY, THURSDAY, FRIDAY, SATURDAY, SUNDAY = range(7)

REGIONS = ("england-wales", "scotland", "northern-ireland", "ireland")

# Holidays declared for a single year, and the regions that observe them.
ONE_OFF_HOLIDAYS: dict[date, tuple[str, tuple[str, ...]]] = {
    date(2022, 6, 3): ("Platinum Jubilee", ("england-wales", "scotland", "northern-ireland")),
    date(2022, 9, 19): ("State funeral", ("england-wales", "scotland", "northern-ireland")),
    date(2023, 5, 8): ("Coronation", ("england-wales", "scotland", "northern-ireland")),
}

# Years in which a standing holiday was moved: (region group, name) -> date.
MOVED_HOLIDAYS: dict[tuple[int, str], date] = {
    (2020, "Early May bank holiday"): date(2020, 5, 8),
    (2022, "Spring bank holiday"): date(2022, 6, 2),
}


def easter_sunday(year: int) -> date:
    """Date of Easter Sunday in the Gregorian calendar (anonymous algorithm)."""
    a = year % 19
    b, c = divmod(year, 100)
    d, e = divmod(b, 4)
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    l = (32 + 2 * e + 2 * i - h - k) % 7  # noqa: E741
    m = (a + 11 * h + 22 * l) // 451
    month, day = divmod(h + l - 7 * m + 114, 31)
    return date(year, month, day + 1)


def nth_weekday(year: int, month: int, weekday: int, n: int) -> date:
    """The n-th given weekday of a month (n starts at 1)."""
    first = date(year, month, 1)
    offset = (weekday - first.weekday()) % 7
    return first + timedelta(days=offset + 7 * (n - 1))


def last_weekday(year: int, month: int, weekday: int) -> date:
    """The last given weekday of a month."""
    if month == 12:
        last = date(year, 12, 31)
    else:
        last = date(year, month + 1, 1) - timedelta(days=1)
    return last - timedelta(days=(last.weekday() - weekday) % 7)


def substitute_day(day: date, taken: set[date] | None = None) -> date:
    """The weekday observed when a fixed-date holiday falls on a weekend.

    The substitute is the next weekday that is not already a holiday, which is
    what pushes Boxing Day to a Tuesday when Christmas Day is on a Sunday.
    """
    taken = taken or set()
    observed = day
    while observed.weekday() >= SATURDAY or observed in taken:
        observed += timedelta(days=1)
    return observed


def _christmas_pair(year: int, second_name: str) -> dict[date, str]:
    christmas = substitute_day(date(year, 12, 25))
    second = substitute_day(date(year, 12, 26), taken={christmas})
    if date(year, 12, 25).weekday() == SATURDAY:
        # Christmas on Saturday: Monday 27th for Christmas, Tuesday 28th for the 26th.
        christmas = date(year, 12, 27)
        second = date(year, 12, 28)
    return {christmas: "Christmas Day", second: second_name}


def _early_may(year: int) -> date:
    return MOVED_HOLIDAYS.get((year, "Early May bank holiday"), nth_weekday(year, 5, MONDAY, 1))


def _spring(year: int) -> date:
    return MOVED_HOLIDAYS.get((year, "Spring bank holiday"), last_weekday(year, 5, MONDAY))


def _england_wales(year: int) -> dict[date, str]:
    easter = easter_sunday(year)
    days = {
        substitute_day(date(year, 1, 1)): "New Year's Day",
        easter - timedelta(days=2): "Good Friday",
        easter + timedelta(days=1): "Easter Monday",
        _early_may(year): "Early May bank holiday",
        _spring(year): "Spring bank holiday",
        last_weekday(year, 8, MONDAY): "Summer bank holiday",
    }
    days.update(_christmas_pair(year, "Boxing Day"))
    return days


def _scotland(year: int) -> dict[date, str]:
    easter = easter_sunday(year)
    new_year = substitute_day(date(year, 1, 1))
    second = substitute_day(date(year, 1, 2), taken={new_year})
    if date(year, 1, 1).weekday() == SATURDAY:
        new_year, second = date(year, 1, 3), date(year, 1, 4)
    days = {
        new_year: "New Year's Day",
        second: "2nd January",
        easter - timedelta(days=2): "Good Friday",
        _early_may(year): "Early May bank holiday",
        _spring(year): "Spring bank holiday",
        nth_weekday(year, 8, MONDAY, 1): "Summer bank holiday",
        substitute_day(date(year, 11, 30)): "St Andrew's Day",
    }
    days.update(_christmas_pair(year, "Boxing Day"))
    return days


def _northern_ireland(year: int) -> dict[date, str]:
    days = _england_wales(year)
    days[substitute_day(date(year, 3, 17))] = "St Patrick's Day"
    days[substitute_day(date(year, 7, 12))] = "Battle of the Boyne"
    return days


def _st_brigid(year: int) -> date | None:
    """First Monday in February, or 1 February itself when that is a Friday."""
    if year < 2023:
        return None
    first = date(year, 2, 1)
    if first.weekday() == FRIDAY:
        return first
    return nth_weekday(year, 2, MONDAY, 1)


def _ireland(year: int) -> dict[date, str]:
    easter = easter_sunday(year)
    days = {
        date(year, 1, 1): "New Year's Day",
        date(year, 3, 17): "St Patrick's Day",
        easter + timedelta(days=1): "Easter Monday",
        nth_weekday(year, 5, MONDAY, 1): "May Day",
        nth_weekday(year, 6, MONDAY, 1): "June holiday",
        nth_weekday(year, 8, MONDAY, 1): "August holiday",
        last_weekday(year, 10, MONDAY): "October holiday",
        date(year, 12, 25): "Christmas Day",
        date(year, 12, 26): "St Stephen's Day",
    }
    brigid = _st_brigid(year)
    if brigid is not None:
        days[brigid] = "St Brigid's Day"
    return days


_REGION_BUILDERS = {
    "england-wales": _england_wales,
    "scotland": _scotland,
    "northern-ireland": _northern_ireland,
    "ireland": _ireland,
}


@lru_cache(maxsize=256)
def holidays_for(region: str, year: int) -> dict[date, str]:
    """Public holidays for a region and year, keyed by the day they are observed."""
    builder = _REGION_BUILDERS.get(region)
    if builder is None:
        raise ValueError(f"unknown region: {region}")
    days = dict(builder(year))
    for day, (name, regions) in ONE_OFF_HOLIDAYS.items():
        if day.year == year and region in regions:
            days[day] = name
    return days


def holiday_name(region: str, day: date) -> str | None:
    return holidays_for(region, day.year).get(day)


def is_holiday(region: str, day: date) -> bool:
    return holiday_name(region, day) is not None


def next_working_day(region: str, day: date, working_days: frozenset[int]) -> date:
    """The first day after `day` that is a working weekday and not a holiday."""
    candidate = day + timedelta(days=1)
    for _ in range(31):
        if candidate.weekday() in working_days and not is_holiday(region, candidate):
            return candidate
        candidate += timedelta(days=1)
    raise ValueError("no working day found within a month")


# ---------------------------------------------------------------------------
# Working patterns
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class WorkingPattern:
    working_days: frozenset[int] = frozenset({0, 1, 2, 3, 4})
    day_start: time = time(8, 0)
    day_end: time = time(17, 0)
    lunch_minutes: int = 30
    max_daily_minutes: int = 480
    takes_emergency_calls: bool = False

    @classmethod
    def from_strings(
        cls,
        working_days: str,
        day_start: str,
        day_end: str,
        lunch_minutes: int = 30,
        max_daily_minutes: int = 480,
        takes_emergency_calls: bool = False,
    ) -> WorkingPattern:
        days = frozenset(int(part) for part in working_days.split(",") if part.strip() != "")
        return cls(
            working_days=days,
            day_start=parse_clock(day_start),
            day_end=parse_clock(day_end),
            lunch_minutes=lunch_minutes,
            max_daily_minutes=max_daily_minutes,
            takes_emergency_calls=takes_emergency_calls,
        )

    def works_on(self, day: date) -> bool:
        return day.weekday() in self.working_days

    def shift(self, day: date) -> TimeWindow:
        return TimeWindow(at(day, self.day_start), at(day, self.day_end))

    @property
    def shift_minutes(self) -> int:
        start = self.day_start.hour * 60 + self.day_start.minute
        end = self.day_end.hour * 60 + self.day_end.minute
        return end - start


# ---------------------------------------------------------------------------
# Postcodes and travel
# ---------------------------------------------------------------------------

_POSTCODE = re.compile(r"^([A-Z]{1,2})(\d{1,2})([A-Z]?)\s*(\d[A-Z]{2})?$")

# Travel time bands, in minutes of driving.
SAME_DISTRICT_MINUTES = 10
SAME_AREA_BASE_MINUTES = 15
SAME_AREA_PER_DISTRICT_MINUTES = 3
SAME_AREA_MAX_MINUTES = 45
NEIGHBOUR_AREA_MINUTES = 40
DISTANT_AREA_MINUTES = 75
UNKNOWN_TRAVEL_MINUTES = 30

# Postcode areas that border each other. Listed once; the lookup is symmetric.
_AREA_BORDERS: dict[str, tuple[str, ...]] = {
    "M": ("SK", "OL", "BL", "WA", "WN"),
    "SK": ("OL", "WA", "ST", "CW", "S"),
    "OL": ("BL", "HX", "HD", "BB"),
    "BL": ("WN", "BB", "PR"),
    "WA": ("WN", "L", "CW", "CH"),
    "WN": ("L", "PR"),
    "L": ("CH", "PR"),
    "PR": ("BB", "FY", "LA"),
    "BB": ("HX", "BD"),
    "LS": ("BD", "WF", "HG", "YO"),
    "BD": ("HX", "HD", "HG"),
    "HX": ("HD",),
    "HD": ("WF", "S"),
    "WF": ("S", "DN"),
    "S": ("DN", "DE", "NG"),
    "B": ("WS", "WV", "DY", "CV"),
    "WS": ("WV", "ST", "DE"),
    "WV": ("DY", "TF"),
    "CV": ("LE", "NN"),
    "NG": ("DE", "LE", "LN"),
    "LE": ("DE", "NN", "PE"),
    "E": ("EC", "N", "IG", "RM", "SE"),
    "EC": ("WC", "N", "SE"),
    "WC": ("W", "NW", "N", "SW"),
    "W": ("NW", "SW", "UB", "TW", "HA"),
    "NW": ("N", "HA", "WD"),
    "N": ("EN",),
    "SW": ("SE", "TW", "KT", "CR", "SM"),
    "SE": ("BR", "CR", "DA"),
    "EH": ("KY", "FK", "ML", "TD"),
    "G": ("PA", "ML", "FK", "KA"),
    "BT": (),
    "CF": ("NP", "SA"),
    "BS": ("BA", "GL"),
}


def _build_neighbours() -> dict[str, frozenset[str]]:
    pairs: dict[str, set[str]] = {}
    for area, borders in _AREA_BORDERS.items():
        pairs.setdefault(area, set())
        for other in borders:
            pairs[area].add(other)
            pairs.setdefault(other, set()).add(area)
    return {area: frozenset(others) for area, others in pairs.items()}


AREA_NEIGHBOURS = _build_neighbours()

# City-centre districts where parking and access add time to every visit.
# An empty tuple means every district in the area.
CONGESTED_DISTRICTS: dict[str, tuple[int, ...]] = {
    "M": (1, 2, 3, 4),
    "L": (1, 2, 3),
    "LS": (1, 2),
    "B": (1, 2, 3, 4, 5),
    "S": (1,),
    "NG": (1,),
    "EC": (),
    "WC": (),
    "W": (1,),
    "SW": (1,),
    "SE": (1,),
    "E": (1,),
    "N": (1,),
    "NW": (1,),
    "EH": (1, 2, 3),
    "G": (1, 2, 3, 4),
    "BT": (1, 2),
    "CF": (10,),
    "BS": (1,),
}
PARKING_ALLOWANCE_MINUTES = 10

# Weekday peaks, when driving takes longer.
PEAK_PERIODS = ((time(7, 30), time(9, 30)), (time(16, 0), time(18, 30)))
PEAK_MULTIPLIER = 1.3


@dataclass(frozen=True)
class Postcode:
    area: str
    district: int
    sub_district: str = ""
    inward: str = ""

    @property
    def outward(self) -> str:
        return f"{self.area}{self.district}{self.sub_district}"

    def __str__(self) -> str:
        return f"{self.outward} {self.inward}".strip()


def parse_postcode(text: str | None) -> Postcode | None:
    """Parse a UK postcode or bare outward code. Returns None if it is not one."""
    if not text:
        return None
    match = _POSTCODE.match(" ".join(text.upper().split()))
    if match is None:
        return None
    area, district, sub_district, inward = match.groups()
    return Postcode(area=area, district=int(district), sub_district=sub_district, inward=inward or "")


def is_congested(postcode: Postcode) -> bool:
    districts = CONGESTED_DISTRICTS.get(postcode.area)
    if districts is None:
        return False
    return not districts or postcode.district in districts


def parking_allowance(postcode_text: str | None) -> int:
    postcode = parse_postcode(postcode_text)
    if postcode is not None and is_congested(postcode):
        return PARKING_ALLOWANCE_MINUTES
    return 0


def in_peak(moment: datetime) -> bool:
    if moment.weekday() >= SATURDAY:
        return False
    clock = moment.time()
    return any(start <= clock < end for start, end in PEAK_PERIODS)


def base_travel_minutes(origin: Postcode, destination: Postcode) -> int:
    """Driving time between two postcodes, off-peak."""
    if origin.area == destination.area:
        if origin.district == destination.district:
            return SAME_DISTRICT_MINUTES
        spread = abs(origin.district - destination.district)
        return min(
            SAME_AREA_BASE_MINUTES + spread * SAME_AREA_PER_DISTRICT_MINUTES,
            SAME_AREA_MAX_MINUTES,
        )
    if destination.area in AREA_NEIGHBOURS.get(origin.area, frozenset()):
        return NEIGHBOUR_AREA_MINUTES
    return DISTANT_AREA_MINUTES


def travel_minutes(
    origin_text: str | None, destination_text: str | None, depart: datetime | None = None
) -> int:
    """Minutes to allow for travel from one site to the next.

    Includes the parking allowance at the destination and the peak-time
    multiplier when the journey starts in a peak period. When either postcode
    is missing or unreadable a flat allowance is used.
    """
    origin = parse_postcode(origin_text)
    destination = parse_postcode(destination_text)
    if origin is None or destination is None:
        return UNKNOWN_TRAVEL_MINUTES
    minutes = float(base_travel_minutes(origin, destination))
    if depart is not None and in_peak(depart):
        minutes *= PEAK_MULTIPLIER
    if is_congested(destination):
        minutes += PARKING_ALLOWANCE_MINUTES
    rounded = int(-(-minutes // 5) * 5)  # round up to 5 minutes
    return max(rounded, MIN_BUFFER_MINUTES)


# ---------------------------------------------------------------------------
# Skills and certificates
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class SkillDefinition:
    name: str
    label: str
    certificate: str | None = None
    implies: tuple[str, ...] = ()

    @property
    def regulated(self) -> bool:
        return self.certificate is not None


SKILL_CATALOGUE: dict[str, SkillDefinition] = {
    definition.name: definition
    for definition in (
        SkillDefinition("plumbing.general", "General plumbing"),
        SkillDefinition("plumbing.bathroom", "Bathroom fitting", implies=("plumbing.general",)),
        SkillDefinition("drainage", "Drains and waste"),
        SkillDefinition("drainage.cctv", "Drain camera survey", implies=("drainage",)),
        SkillDefinition("heating.general", "Radiators and controls", implies=("plumbing.general",)),
        SkillDefinition(
            "heating.underfloor", "Underfloor heating", implies=("heating.general", "plumbing.general")
        ),
        SkillDefinition(
            "gas.boiler", "Gas boilers", certificate="Gas Safe (CENWAT)",
            implies=("heating.general", "plumbing.general"),
        ),
        SkillDefinition("gas.cooker", "Gas cookers and hobs", certificate="Gas Safe (CKR1)"),
        SkillDefinition("gas.fire", "Gas fires", certificate="Gas Safe (HTR1)"),
        SkillDefinition(
            "gas.landlord", "Landlord gas safety checks", certificate="Gas Safe (CPA1)",
            implies=("gas.boiler", "gas.cooker"),
        ),
        SkillDefinition("unvented", "Unvented hot water cylinders", certificate="G3 Unvented"),
        SkillDefinition("oil.boiler", "Oil boilers", certificate="OFTEC"),
        SkillDefinition("heatpump", "Heat pumps", certificate="MCS heat pump"),
        SkillDefinition("electrical.domestic", "Domestic electrics", certificate="18th Edition"),
        SkillDefinition(
            "electrical.testing", "Inspection and testing", certificate="2391 Inspection & Testing",
            implies=("electrical.domestic",),
        ),
        SkillDefinition(
            "electrical.ev", "EV charge points", certificate="EV charging (2921)",
            implies=("electrical.domestic",),
        ),
        SkillDefinition("electrical.pat", "Portable appliance testing"),
        SkillDefinition("electrical.commercial", "Three-phase and commercial", certificate="18th Edition"),
        SkillDefinition("tiling", "Tiling"),
        SkillDefinition("joinery", "Joinery"),
    )
}

MAX_SKILL_LEVEL = 3

# Regulated work an apprentice attends must have a qualified person on the job.
APPRENTICE_MAX_SOLO_LEVEL = 1


@dataclass(frozen=True)
class SkillGrant:
    skill: str
    level: int = 1
    certified_until: date | None = None

    def valid_on(self, day: date) -> bool:
        """A regulated skill only counts while its certificate is in date."""
        definition = SKILL_CATALOGUE.get(self.skill)
        if definition is None or not definition.regulated:
            return True
        return self.certified_until is not None and self.certified_until >= day


def parse_requirement(text: str) -> tuple[str, int]:
    """Split 'gas.boiler:2' into the skill name and the minimum level."""
    name, _, level = text.strip().lower().partition(":")
    if not level:
        return name, 1
    return name, max(1, min(MAX_SKILL_LEVEL, int(level)))


def parse_requirements(items: Iterable[str]) -> dict[str, int]:
    required: dict[str, int] = {}
    for item in items:
        if not item or not item.strip():
            continue
        name, level = parse_requirement(item)
        required[name] = max(level, required.get(name, 0))
    return required


def effective_skills(grants: Iterable[SkillGrant], day: date) -> dict[str, int]:
    """The skills a crew member can use on a day, with implied skills filled in.

    Out-of-date certificates remove the regulated skill and anything it would
    have implied. An implied skill takes the level of the skill implying it
    unless the crew member holds it at a higher level in its own right.
    """
    levels: dict[str, int] = {}

    def grant(name: str, level: int, seen: frozenset[str]) -> None:
        if level > levels.get(name, 0):
            levels[name] = level
        definition = SKILL_CATALOGUE.get(name)
        if definition is None:
            return
        for implied in definition.implies:
            if implied in seen:
                continue
            implied_definition = SKILL_CATALOGUE.get(implied)
            if implied_definition is not None and implied_definition.regulated:
                # A certificate is never implied; it has to be held.
                continue
            grant(implied, level, seen | {implied})

    for item in grants:
        if item.valid_on(day):
            grant(item.skill, min(item.level, MAX_SKILL_LEVEL), frozenset({item.skill}))
    return levels


def expiring_certificates(
    grants: Iterable[SkillGrant], day: date, within_days: int = 30
) -> list[SkillGrant]:
    """Regulated skills whose certificate lapses within the given number of days."""
    horizon = day + timedelta(days=within_days)
    lapsing = []
    for item in grants:
        definition = SKILL_CATALOGUE.get(item.skill)
        if definition is None or not definition.regulated or item.certified_until is None:
            continue
        if day <= item.certified_until <= horizon:
            lapsing.append(item)
    return sorted(lapsing, key=lambda item: item.certified_until)


# ---------------------------------------------------------------------------
# Inputs and results
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class Booking:
    """Something already in a crew member's diary."""

    window: TimeWindow
    postcode: str | None = None
    job_id: int | None = None
    appointment_id: int | None = None
    priority: str = "normal"


@dataclass(frozen=True)
class CrewProfile:
    crew_member_id: int
    name: str
    pattern: WorkingPattern = field(default_factory=WorkingPattern)
    skills: tuple[SkillGrant, ...] = ()
    home_postcode: str | None = None
    time_off: tuple[tuple[date, date], ...] = ()
    is_apprentice: bool = False

    def on_leave(self, day: date) -> bool:
        return any(start <= day <= end for start, end in self.time_off)


@dataclass(frozen=True)
class JobRequirement:
    job_id: int
    duration_minutes: int
    postcode: str | None = None
    required_skills: dict[str, int] = field(default_factory=dict)
    priority: str = "normal"
    earliest: datetime | None = None
    latest: datetime | None = None
    preferred_windows: tuple[tuple[time, time], ...] = ()
    region: str = "england-wales"


@dataclass(frozen=True)
class Violation:
    code: str
    message: str
    blocking: bool = True


@dataclass(frozen=True)
class SlotSuggestion:
    crew_member_id: int
    crew_name: str
    start: datetime
    end: datetime
    travel_minutes: int
    score: float
    warnings: tuple[str, ...] = ()


def blocking(violations: Iterable[Violation]) -> list[Violation]:
    return [violation for violation in violations if violation.blocking]


def summarise(violations: Iterable[Violation]) -> str:
    return "; ".join(violation.message for violation in violations)


def bookings_on(bookings: Iterable[Booking], day: date) -> list[Booking]:
    """Bookings that start on a day, in start order."""
    return sorted(
        (booking for booking in bookings if booking.window.day == day),
        key=lambda booking: booking.window.start,
    )


def neighbours(bookings: Sequence[Booking], window: TimeWindow) -> tuple[Booking | None, Booking | None]:
    """The booking before and the booking after a window on the same day."""
    previous = following = None
    for booking in bookings_on(bookings, window.day):
        if booking.window.end <= window.start:
            previous = booking
        elif booking.window.start >= window.end and following is None:
            following = booking
    return previous, following


# ---------------------------------------------------------------------------
# Rule checks
# ---------------------------------------------------------------------------

def check_duration(requirement: JobRequirement) -> list[Violation]:
    if requirement.duration_minutes < MIN_JOB_MINUTES:
        return [Violation("duration.short", f"a visit must be at least {MIN_JOB_MINUTES} minutes")]
    if requirement.duration_minutes > MAX_JOB_MINUTES:
        return [
            Violation(
                "duration.long",
                "a single visit cannot be longer than 12 hours; split the job into visits",
            )
        ]
    return []


def check_working_day(
    profile: CrewProfile, requirement: JobRequirement, window: TimeWindow
) -> list[Violation]:
    """The crew member works that weekday, is not on leave, and it is not a holiday."""
    violations = []
    day = window.day
    emergency_cover = requirement.priority == "emergency" and profile.pattern.takes_emergency_calls

    if profile.on_leave(day):
        violations.append(
            Violation("day.leave", f"{profile.name} is on leave on {day:%d %b}")
        )
    if not profile.pattern.works_on(day) and not emergency_cover:
        violations.append(
            Violation("day.not_worked", f"{profile.name} does not work on {day:%A}s")
        )
    name = holiday_name(requirement.region, day)
    if name is not None and not emergency_cover:
        violations.append(Violation("day.holiday", f"{day:%d %b} is a public holiday ({name})"))
    return violations


def allowed_hours(profile: CrewProfile, requirement: JobRequirement, day: date) -> TimeWindow:
    """The span of the day a job of this priority may occupy for this crew member."""
    shift = profile.pattern.shift(day)
    if requirement.priority == "emergency" and profile.pattern.takes_emergency_calls:
        start = min(shift.start, at(day, EMERGENCY_EARLIEST))
        end = max(shift.end, at(day, EMERGENCY_LATEST))
        return TimeWindow(start, end)
    overrun = OVERRUN_ALLOWANCE_MINUTES.get(requirement.priority, 0)
    return TimeWindow(shift.start, shift.end + timedelta(minutes=overrun))


def check_shift_hours(
    profile: CrewProfile, requirement: JobRequirement, window: TimeWindow
) -> list[Violation]:
    allowed = allowed_hours(profile, requirement, window.day)
    if allowed.contains(window):
        return []
    if window.start < allowed.start:
        return [
            Violation(
                "hours.early",
                f"{profile.name} starts at {allowed.start:%H:%M}; this visit starts at {window.start:%H:%M}",
            )
        ]
    return [
        Violation(
            "hours.late",
            f"this visit ends at {window.end:%H:%M}, after {profile.name}'s day ends at {allowed.end:%H:%M}",
        )
    ]


def booked_minutes(bookings: Iterable[Booking], day: date) -> int:
    return sum(booking.window.minutes for booking in bookings_on(bookings, day))


def check_daily_load(
    profile: CrewProfile,
    requirement: JobRequirement,
    window: TimeWindow,
    bookings: Sequence[Booking],
) -> list[Violation]:
    """Booked time on the day, with this visit added, stays within the daily maximum."""
    allowance = DAILY_OVERTIME_MINUTES.get(requirement.priority, 0)
    limit = profile.pattern.max_daily_minutes + allowance
    total = booked_minutes(bookings, window.day) + window.minutes
    if total <= limit:
        return []
    return [
        Violation(
            "load.daily",
            f"{profile.name} would have {total} minutes booked on {window.day:%d %b}; the limit is {limit}",
        )
    ]


def lunch_gap_remains(
    profile: CrewProfile, window: TimeWindow, bookings: Sequence[Booking]
) -> bool:
    """Whether a lunch break still fits in the lunch window once this visit is added."""
    needed = profile.pattern.lunch_minutes
    if needed <= 0:
        return True
    day = window.day
    lunch = TimeWindow(at(day, LUNCH_WINDOW[0]), at(day, LUNCH_WINDOW[1]))
    busy = sorted(
        [booking.window for booking in bookings_on(bookings, day)] + [window],
        key=lambda item: item.start,
    )
    cursor = lunch.start
    for item in busy:
        if item.end <= cursor:
            continue
        if item.start >= lunch.end:
            break
        if (item.start - cursor).total_seconds() // 60 >= needed:
            return True
        cursor = max(cursor, item.end)
    return (lunch.end - cursor).total_seconds() // 60 >= needed


def check_lunch(
    profile: CrewProfile,
    requirement: JobRequirement,
    window: TimeWindow,
    bookings: Sequence[Booking],
) -> list[Violation]:
    if requirement.priority == "emergency":
        return []
    if profile.pattern.shift_minutes <= LUNCH_REQUIRED_AFTER_MINUTES:
        return []
    if lunch_gap_remains(profile, window, bookings):
        return []
    return [
        Violation(
            "hours.lunch",
            f"this leaves {profile.name} no {profile.pattern.lunch_minutes}-minute break "
            f"between {LUNCH_WINDOW[0]:%H:%M} and {LUNCH_WINDOW[1]:%H:%M}",
            blocking=False,
        )
    ]


def check_rest(
    profile: CrewProfile, window: TimeWindow, bookings: Sequence[Booking]
) -> list[Violation]:
    """Eleven hours between the end of one working day and the start of the next."""
    rest = timedelta(hours=MIN_REST_HOURS)
    violations = []
    previous_day = bookings_on(bookings, window.day - timedelta(days=1))
    if previous_day:
        last_finish = max(booking.window.end for booking in previous_day)
        if window.start - last_finish < rest:
            violations.append(
                Violation(
                    "rest.before",
                    f"{profile.name} finished at {last_finish:%H:%M} the day before; "
                    f"{MIN_REST_HOURS} hours' rest is required",
                )
            )
    next_day = bookings_on(bookings, window.day + timedelta(days=1))
    if next_day:
        first_start = min(booking.window.start for booking in next_day)
        if first_start - window.end < rest:
            violations.append(
                Violation(
                    "rest.after",
                    f"{profile.name} starts at {first_start:%H:%M} the next day; "
                    f"{MIN_REST_HOURS} hours' rest is required",
                )
            )
    return violations


def travel_before(
    profile: CrewProfile, requirement: JobRequirement, window: TimeWindow, previous: Booking | None
) -> int:
    """Minutes of travel needed to reach this visit from wherever the crew member is."""
    if previous is None:
        # First visit of the day: the journey from home is in the crew member's own time
        # unless it is unusually long.
        from_home = travel_minutes(profile.home_postcode, requirement.postcode, None)
        return max(0, from_home - NEIGHBOUR_AREA_MINUTES)
    return travel_minutes(previous.postcode, requirement.postcode, previous.window.end)


def travel_after(requirement: JobRequirement, window: TimeWindow, following: Booking | None) -> int:
    if following is None:
        return 0
    return travel_minutes(requirement.postcode, following.postcode, window.end)


def check_conflicts(
    profile: CrewProfile,
    requirement: JobRequirement,
    window: TimeWindow,
    bookings: Sequence[Booking],
) -> list[Violation]:
    """No overlap with the diary, and enough time to travel to and from neighbours."""
    for booking in bookings:
        if booking.window.overlaps(window):
            return [
                Violation(
                    "diary.overlap",
                    f"{profile.name} is already booked {booking.window.start:%H:%M}"
                    f"-{booking.window.end:%H:%M}",
                )
            ]

    violations = []
    previous, following = neighbours(bookings, window)
    if previous is not None:
        needed = travel_before(profile, requirement, window, previous)
        available = previous.window.gap_to(window)
        if available < needed:
            violations.append(
                Violation(
                    "travel.before",
                    f"{needed} minutes are needed to travel from the previous visit; "
                    f"only {available} are free",
                )
            )
    if following is not None:
        needed = travel_after(requirement, window, following)
        available = window.gap_to(following.window)
        if available < needed:
            violations.append(
                Violation(
                    "travel.after",
                    f"{needed} minutes are needed to reach the next visit; only {available} are free",
                )
            )
    return violations


def missing_skills(profile: CrewProfile, requirement: JobRequirement, day: date) -> list[str]:
    """Required skills the crew member does not hold at the required level on the day."""
    held = effective_skills(profile.skills, day)
    return sorted(
        name
        for name, level in requirement.required_skills.items()
        if held.get(name, 0) < level
    )


def check_skills(
    profile: CrewProfile, requirement: JobRequirement, window: TimeWindow
) -> list[Violation]:
    violations = []
    day = window.day
    missing = missing_skills(profile, requirement, day)
    if missing:
        lapsed = [
            item.skill
            for item in profile.skills
            if item.skill in missing and not item.valid_on(day)
        ]
        for name in missing:
            definition = SKILL_CATALOGUE.get(name)
            label = definition.label if definition else name
            if name in lapsed and definition is not None:
                message = f"{profile.name}'s {definition.certificate} certificate is out of date"
            else:
                message = f"{profile.name} is not qualified for {label.lower()}"
            violations.append(Violation(f"skill.missing.{name}", message))

    if profile.is_apprentice:
        for name, level in requirement.required_skills.items():
            definition = SKILL_CATALOGUE.get(name)
            regulated = definition is not None and definition.regulated
            if regulated or level > APPRENTICE_MAX_SOLO_LEVEL:
                violations.append(
                    Violation(
                        "skill.apprentice",
                        f"{profile.name} is an apprentice and cannot attend this work alone",
                    )
                )
                break
    return violations


def in_preferred_window(requirement: JobRequirement, window: TimeWindow) -> bool:
    if not requirement.preferred_windows:
        return True
    start, end = window.start.time(), window.end.time()
    return any(low <= start and end <= high for low, high in requirement.preferred_windows)


def check_customer_window(requirement: JobRequirement, window: TimeWindow) -> list[Violation]:
    violations = []
    if requirement.earliest is not None and window.start < requirement.earliest:
        violations.append(
            Violation(
                "customer.earliest",
                f"the customer is not available before {requirement.earliest:%d %b %H:%M}",
            )
        )
    if requirement.latest is not None and window.end > requirement.latest:
        violations.append(
            Violation(
                "customer.latest",
                f"the work must be finished by {requirement.latest:%d %b %H:%M}",
            )
        )
    if not in_preferred_window(requirement, window):
        violations.append(
            Violation(
                "customer.preferred",
                "this is outside the times the customer said they prefer",
                blocking=False,
            )
        )
    return violations


def check_notice(requirement: JobRequirement, window: TimeWindow, now: datetime) -> list[Violation]:
    if window.start < now:
        return [Violation("notice.past", "this time has already passed")]
    notice = MIN_NOTICE_MINUTES.get(requirement.priority, 0)
    if (window.start - now).total_seconds() // 60 < notice:
        return [
            Violation(
                "notice.short",
                f"{requirement.priority} jobs need {notice} minutes' notice",
                blocking=False,
            )
        ]
    return []


def check_assignment(
    profile: CrewProfile,
    requirement: JobRequirement,
    start: datetime,
    bookings: Sequence[Booking],
    now: datetime,
) -> list[Violation]:
    """Every rule, for one crew member, one job and one start time.

    Returns blocking violations and warnings together; use `blocking()` to
    tell whether the assignment can go ahead.
    """
    duration = check_duration(requirement)
    if duration:
        return duration
    window = window_from(start, requirement.duration_minutes)
    violations: list[Violation] = []
    violations += check_working_day(profile, requirement, window)
    violations += check_shift_hours(profile, requirement, window)
    violations += check_conflicts(profile, requirement, window, bookings)
    violations += check_daily_load(profile, requirement, window, bookings)
    violations += check_rest(profile, window, bookings)
    violations += check_skills(profile, requirement, window)
    violations += check_customer_window(requirement, window)
    violations += check_notice(requirement, window, now)
    violations += check_lunch(profile, requirement, window, bookings)
    return violations


# ---------------------------------------------------------------------------
# Slot search and scoring
# ---------------------------------------------------------------------------

# Score weights. Higher scores are better slots.
WEIGHT_TRAVEL = 1.0
WEIGHT_WAIT_PER_DAY = {"normal": 2.0, "urgent": 12.0, "emergency": 60.0}
WEIGHT_PREFERRED = 15.0
WEIGHT_IDLE_GAP = 0.2
WEIGHT_SKILL_MARGIN = 3.0
WEIGHT_WARNING = 8.0
BASE_SCORE = 100.0


def candidate_starts(
    profile: CrewProfile, requirement: JobRequirement, day: date, now: datetime
) -> list[datetime]:
    """Start times on the slot grid that keep the visit inside the allowed hours."""
    allowed = allowed_hours(profile, requirement, day)
    first = round_up_to_slot(max(allowed.start, now))
    last = allowed.end - timedelta(minutes=requirement.duration_minutes)
    starts = []
    moment = first
    while moment <= last:
        starts.append(moment)
        moment += timedelta(minutes=SLOT_MINUTES)
    return starts


def idle_gap_minutes(window: TimeWindow, bookings: Sequence[Booking], travel_in: int) -> int:
    """Unused minutes this slot leaves between itself and the visit before it."""
    previous, _ = neighbours(bookings, window)
    if previous is None:
        return 0
    return max(0, previous.window.gap_to(window) - travel_in)


def skill_margin(profile: CrewProfile, requirement: JobRequirement, day: date) -> int:
    """How far above the required levels the crew member is, summed over skills.

    A large margin means a senior person on simple work, which the ranking
    avoids so that senior people stay free for the work only they can do.
    """
    held = effective_skills(profile.skills, day)
    return sum(
        max(0, held.get(name, 0) - level) for name, level in requirement.required_skills.items()
    )


def score_slot(
    profile: CrewProfile,
    requirement: JobRequirement,
    window: TimeWindow,
    bookings: Sequence[Booking],
    now: datetime,
    warnings: int = 0,
) -> tuple[float, int]:
    """Score a slot that has passed the rules. Returns the score and the inbound travel."""
    previous, following = neighbours(bookings, window)
    travel_in = travel_before(profile, requirement, window, previous)
    travel_out = travel_after(requirement, window, following)

    score = BASE_SCORE
    score -= WEIGHT_TRAVEL * (travel_in + travel_out)
    wait_days = max(0.0, (window.start - now).total_seconds() / 86_400)
    score -= WEIGHT_WAIT_PER_DAY.get(requirement.priority, 2.0) * wait_days
    if requirement.preferred_windows and in_preferred_window(requirement, window):
        score += WEIGHT_PREFERRED
    score -= WEIGHT_IDLE_GAP * idle_gap_minutes(window, bookings, travel_in)
    score -= WEIGHT_SKILL_MARGIN * skill_margin(profile, requirement, window.day)
    score -= WEIGHT_WARNING * warnings
    return round(score, 2), travel_in


def slots_for_crew(
    profile: CrewProfile,
    requirement: JobRequirement,
    bookings: Sequence[Booking],
    start_day: date,
    days: int,
    now: datetime,
    per_day: int = 3,
) -> list[SlotSuggestion]:
    """The best few slots per day for one crew member."""
    suggestions: list[SlotSuggestion] = []
    for day in daterange(start_day, days):
        day_best: list[SlotSuggestion] = []
        for start in candidate_starts(profile, requirement, day, now):
            violations = check_assignment(profile, requirement, start, bookings, now)
            if blocking(violations):
                continue
            window = window_from(start, requirement.duration_minutes)
            score, travel_in = score_slot(
                profile, requirement, window, bookings, now, warnings=len(violations)
            )
            day_best.append(
                SlotSuggestion(
                    crew_member_id=profile.crew_member_id,
                    crew_name=profile.name,
                    start=window.start,
                    end=window.end,
                    travel_minutes=travel_in,
                    score=score,
                    warnings=tuple(violation.message for violation in violations),
                )
            )
        day_best.sort(key=lambda slot: (-slot.score, slot.start))
        suggestions.extend(_spread(day_best, per_day, requirement.duration_minutes))
    return suggestions


def _spread(slots: list[SlotSuggestion], keep: int, duration_minutes: int) -> list[SlotSuggestion]:
    """Keep the best slots that do not overlap one another, so the choices differ."""
    chosen: list[SlotSuggestion] = []
    for slot in slots:
        if len(chosen) >= keep:
            break
        if all(slot.start >= other.end or slot.end <= other.start for other in chosen):
            chosen.append(slot)
    return chosen


def find_slots(
    profiles: Sequence[CrewProfile],
    requirement: JobRequirement,
    bookings_by_crew: dict[int, Sequence[Booking]],
    start_day: date,
    days: int,
    now: datetime,
    limit: int = 10,
) -> list[SlotSuggestion]:
    """Ranked slots across the crew for a job, best first."""
    if check_duration(requirement):
        return []
    suggestions: list[SlotSuggestion] = []
    for profile in profiles:
        bookings = bookings_by_crew.get(profile.crew_member_id, ())
        suggestions.extend(
            slots_for_crew(profile, requirement, bookings, start_day, days, now)
        )
    suggestions.sort(key=lambda slot: (-slot.score, slot.start, slot.crew_member_id))
    return suggestions[:limit]


def qualified_crew(
    profiles: Sequence[CrewProfile], requirement: JobRequirement, day: date
) -> list[CrewProfile]:
    """Crew members who hold every required skill on the day."""
    return [profile for profile in profiles if not missing_skills(profile, requirement, day)]


def day_utilisation(profile: CrewProfile, bookings: Sequence[Booking], day: date) -> float:
    """Share of the crew member's bookable minutes that are booked on a day."""
    if not profile.pattern.works_on(day) or profile.on_leave(day):
        return 0.0
    capacity = min(profile.pattern.max_daily_minutes, profile.pattern.shift_minutes)
    if capacity <= 0:
        return 0.0
    return round(min(1.0, booked_minutes(bookings, day) / capacity), 3)


def route_minutes(profile: CrewProfile, bookings: Sequence[Booking], day: date) -> int:
    """Total travel between a crew member's visits on a day, in diary order."""
    visits = bookings_on(bookings, day)
    total = 0
    for previous, following in zip(visits, visits[1:]):
        total += travel_minutes(previous.postcode, following.postcode, previous.window.end)
    return total
