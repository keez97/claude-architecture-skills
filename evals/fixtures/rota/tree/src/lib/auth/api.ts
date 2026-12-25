import { and, eq, isNull } from "drizzle-orm";

import { db } from "@/db";
import { apiTokens, users, type MemberRole, type Venue, type VenueMember } from "@/db/schema";

import { bearerToken } from "../http";
import { roleAtLeast } from "./roles";
import { findMembership, type Session } from "./session";
import { hashToken } from "./tokens";

/**
 * The user behind a mobile app request, from its bearer token, or null. Also
 * notes when the token was last used, which the account page shows per device.
 */
export async function getApiSession(request: Request): Promise<Session | null> {
  const token = bearerToken(request);
  if (!token) return null;

  const [row] = await db
    .select({
      sessionId: apiTokens.id,
      userId: users.id,
      name: users.name,
      email: users.email,
    })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .where(and(eq(apiTokens.tokenHash, hashToken(token)), isNull(apiTokens.revokedAt)))
    .limit(1);
  if (!row) return null;

  await db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, row.sessionId));
  return row;
}

/**
 * The API counterpart of `requireMember`: the caller's membership of the
 * venue when they hold at least `minimumRole`, otherwise null.
 */
export async function apiMember(
  session: Session,
  venueId: string,
  minimumRole: MemberRole = "staff",
): Promise<{ member: VenueMember; venue: Venue } | null> {
  const membership = await findMembership(session.userId, venueId);
  if (!membership || !roleAtLeast(membership.member.role, minimumRole)) return null;
  return membership;
}
