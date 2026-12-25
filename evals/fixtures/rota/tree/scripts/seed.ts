import { db } from "../src/db";
import { publicHolidays, rotaWeeks, shifts, users, venueMembers, venues } from "../src/db/schema";
import { hashPassword } from "../src/lib/auth/password";
import { addDays, weekStartFor } from "../src/lib/dates";
import { localToday } from "../src/lib/time";

const PASSWORD = "rota-demo-password";

const PEOPLE = [
  { name: "Maya Okafor", email: "maya@harbourkitchen.example", role: "owner", position: "Owner", type: "full_time", rate: 4200 },
  { name: "Tom Brennan", email: "tom@harbourkitchen.example", role: "manager", position: "Floor", type: "full_time", rate: 3400 },
  { name: "Anh Tran", email: "anh@harbourkitchen.example", role: "staff", position: "Chef", type: "full_time", rate: 3250 },
  { name: "Lucia Romano", email: "lucia@harbourkitchen.example", role: "staff", position: "Kitchen", type: "part_time", rate: 2890 },
  { name: "Ben Fraser", email: "ben@harbourkitchen.example", role: "staff", position: "Bar", type: "casual", rate: 2710 },
  { name: "Aroha Parata", email: "aroha@harbourkitchen.example", role: "staff", position: "Barista", type: "casual", rate: 2650 },
  { name: "Sam Whitfield", email: "sam@harbourkitchen.example", role: "staff", position: "Floor", type: "casual", rate: 2580 },
  { name: "Jess Nguyen", email: "jess@harbourkitchen.example", role: "staff", position: "Floor", type: "part_time", rate: 2740 },
] as const;

/** Start, end and break of the pattern each person works, by position in the list. */
const PATTERNS = [
  { days: [0, 1, 2, 3, 4], start: 9 * 60, end: 17 * 60, breakMinutes: 30 },
  { days: [1, 2, 3, 4, 5], start: 15 * 60, end: 23 * 60, breakMinutes: 30 },
  { days: [2, 3, 4, 5, 6], start: 14 * 60, end: 22 * 60 + 30, breakMinutes: 30 },
  { days: [3, 4, 5], start: 16 * 60, end: 22 * 60, breakMinutes: 30 },
  { days: [4, 5, 6], start: 18 * 60, end: 25 * 60, breakMinutes: 30 },
  { days: [0, 1, 5, 6], start: 6 * 60 + 30, end: 12 * 60 + 30, breakMinutes: 0 },
  { days: [4, 5, 6], start: 11 * 60, end: 16 * 60, breakMinutes: 0 },
  { days: [0, 2, 5], start: 17 * 60, end: 22 * 60, breakMinutes: 0 },
];

async function seedVenue(name: string, timezone: string, region: string, userIds: string[]) {
  const today = localToday(timezone);
  const weekStart = weekStartFor(today, 1);

  const [venue] = await db
    .insert(venues)
    .values({ name, timezone, region, payPeriodAnchor: weekStart, accountantEmail: "accounts@ledgerlane.example" })
    .returning();

  const members = await db
    .insert(venueMembers)
    .values(
      PEOPLE.map((person, index) => ({
        venueId: venue!.id,
        userId: userIds[index]!,
        role: person.role,
        position: person.position,
        employmentType: person.type,
        hourlyRate: person.rate,
        contractedHours: person.type === "full_time" ? 38 : person.type === "part_time" ? 20 : null,
      })),
    )
    .returning();

  await db.insert(rotaWeeks).values({
    venueId: venue!.id,
    weekStart,
    status: "published",
    publishedAt: new Date(),
    publishedBy: userIds[1]!,
  });
  await db.insert(shifts).values(
    members.flatMap((member, index) =>
      PATTERNS[index]!.days.map((day) => ({
        venueId: venue!.id,
        memberId: member.id,
        date: addDays(weekStart, day),
        startMinutes: PATTERNS[index]!.start,
        endMinutes: PATTERNS[index]!.end,
        breakMinutes: PATTERNS[index]!.breakMinutes,
        position: member.position,
        status: "published" as const,
        createdBy: userIds[1]!,
      })),
    ),
  );
  await db.insert(publicHolidays).values({ venueId: venue!.id, date: addDays(weekStart, 13), name: "Demo holiday" });
}

async function main() {
  const passwordHash = await hashPassword(PASSWORD);
  const created = await db
    .insert(users)
    .values(PEOPLE.map((person) => ({ name: person.name, email: person.email, passwordHash })))
    .returning({ id: users.id });
  const userIds = created.map((user) => user.id);

  await seedVenue("Harbour Kitchen", "Australia/Sydney", "NSW", userIds);
  await seedVenue("Harbour Kitchen Ponsonby", "Pacific/Auckland", "NZ", userIds);

  console.log(`Seeded two venues and ${PEOPLE.length} people. Password for everyone: ${PASSWORD}`);
  console.log(`Manager: ${PEOPLE[1].email}   Staff: ${PEOPLE[4].email}`);
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
