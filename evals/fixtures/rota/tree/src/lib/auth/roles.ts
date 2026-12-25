import type { MemberRole } from "@/db/schema";

const RANK: Record<MemberRole, number> = {
  staff: 1,
  manager: 2,
  owner: 3,
};

/** True when `role` is `minimum` or higher: an owner passes a manager check. */
export function roleAtLeast(role: MemberRole, minimum: MemberRole): boolean {
  return RANK[role] >= RANK[minimum];
}

export function isManager(role: MemberRole): boolean {
  return roleAtLeast(role, "manager");
}

/** Roles a person holding `role` may give to someone else. Nobody hands out their own rank or above, except owners. */
export function assignableRoles(role: MemberRole): MemberRole[] {
  if (role === "owner") return ["staff", "manager", "owner"];
  if (role === "manager") return ["staff"];
  return [];
}

export function roleLabel(role: MemberRole): string {
  return role === "owner" ? "Owner" : role === "manager" ? "Manager" : "Staff";
}
