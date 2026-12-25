import { and, asc, eq, ne } from "drizzle-orm";

import { db } from "@/db";
import { users, venueMembers, type VenueMember } from "@/db/schema";
import type { StaffUpdateInput } from "@/lib/validation/staff";

export interface StaffRow {
  member: VenueMember;
  name: string;
  email: string;
  phone: string | null;
}

/** Everyone at a venue, active first, then by name. */
export async function listStaff(venueId: string, options: { includeInactive?: boolean } = {}): Promise<StaffRow[]> {
  const conditions = [eq(venueMembers.venueId, venueId)];
  if (!options.includeInactive) conditions.push(eq(venueMembers.active, true));

  const rows = await db
    .select({ member: venueMembers, name: users.name, email: users.email, phone: users.phone })
    .from(venueMembers)
    .innerJoin(users, eq(users.id, venueMembers.userId))
    .where(and(...conditions))
    .orderBy(asc(users.name));
  return [...rows.filter((row) => row.member.active), ...rows.filter((row) => !row.member.active)];
}

export async function getStaffMember(memberId: string): Promise<StaffRow | null> {
  const [row] = await db
    .select({ member: venueMembers, name: users.name, email: users.email, phone: users.phone })
    .from(venueMembers)
    .innerJoin(users, eq(users.id, venueMembers.userId))
    .where(eq(venueMembers.id, memberId))
    .limit(1);
  return row ?? null;
}

/** Updates a person's role, position and employment basis. */
export async function updateStaffMember(input: StaffUpdateInput): Promise<VenueMember | null> {
  const [member] = await db
    .update(venueMembers)
    .set({
      role: input.role,
      position: input.position,
      employmentType: input.employmentType,
      contractedHours: input.contractedHours,
    })
    .where(eq(venueMembers.id, input.memberId))
    .returning();
  return member ?? null;
}

/** Sets a person's base hourly rate, in cents. */
export async function updatePayRate(memberId: string, hourlyRate: number): Promise<VenueMember | null> {
  const [member] = await db
    .update(venueMembers)
    .set({ hourlyRate })
    .where(eq(venueMembers.id, memberId))
    .returning();
  return member ?? null;
}

export type DeactivateResult = { ok: true; member: VenueMember } | { ok: false; reason: "not_found" | "last_owner" };

/**
 * Takes a person off the venue. Their past shifts and timesheets stay; they
 * no longer appear on the rota and can no longer open the venue. The last
 * owner of a venue cannot be removed.
 */
export async function deactivateStaffMember(memberId: string): Promise<DeactivateResult> {
  const [existing] = await db.select().from(venueMembers).where(eq(venueMembers.id, memberId)).limit(1);
  if (!existing) return { ok: false, reason: "not_found" };

  if (existing.role === "owner") {
    const otherOwners = await db
      .select({ id: venueMembers.id })
      .from(venueMembers)
      .where(
        and(
          eq(venueMembers.venueId, existing.venueId),
          eq(venueMembers.role, "owner"),
          eq(venueMembers.active, true),
          ne(venueMembers.id, memberId),
        ),
      );
    if (otherOwners.length === 0) return { ok: false, reason: "last_owner" };
  }

  const [member] = await db
    .update(venueMembers)
    .set({ active: false })
    .where(eq(venueMembers.id, memberId))
    .returning();
  return { ok: true, member: member! };
}

/** The distinct positions in use at a venue, for the editor's dropdowns. */
export async function listPositions(venueId: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ position: venueMembers.position })
    .from(venueMembers)
    .where(and(eq(venueMembers.venueId, venueId), eq(venueMembers.active, true)))
    .orderBy(asc(venueMembers.position));
  return rows.map((row) => row.position);
}
