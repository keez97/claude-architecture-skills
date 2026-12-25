import { and, eq, gt } from "drizzle-orm";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";

import { db } from "@/db";
import { sessions, users, venueMembers, venues, type MemberRole, type Venue, type VenueMember } from "@/db/schema";

import { SESSION_COOKIE, SESSION_DAYS } from "../constants";
import { isProduction } from "../env";
import { roleAtLeast } from "./roles";
import { hashToken, newToken } from "./tokens";

export interface Session {
  sessionId: string;
  userId: string;
  name: string;
  email: string;
}

export interface MemberContext {
  session: Session;
  member: VenueMember;
  venue: Venue;
}

/**
 * The signed-in user, or null. Reads the session cookie and looks the session
 * up; the lookup is cached for the duration of the request, so layouts, pages
 * and actions can all call this freely.
 */
export const getSession = cache(async (): Promise<Session | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const [row] = await db
    .select({
      sessionId: sessions.id,
      userId: users.id,
      name: users.name,
      email: users.email,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, new Date())))
    .limit(1);

  return row ?? null;
});

/** The signed-in user; sends the browser to the sign-in page when there is none. */
export async function requireSession(): Promise<Session> {
  const session = await getSession();
  if (!session) redirect("/sign-in");
  return session;
}

/** The user's active membership of a venue, with the venue, or null. */
export const findMembership = cache(
  async (userId: string, venueId: string): Promise<{ member: VenueMember; venue: Venue } | null> => {
    const [row] = await db
      .select({ member: venueMembers, venue: venues })
      .from(venueMembers)
      .innerJoin(venues, eq(venues.id, venueMembers.venueId))
      .where(
        and(
          eq(venueMembers.userId, userId),
          eq(venueMembers.venueId, venueId),
          eq(venueMembers.active, true),
        ),
      )
      .limit(1);
    return row ?? null;
  },
);

/**
 * The caller's membership of the venue. Responds with "not found" when the
 * caller is not signed in to a membership of this venue or holds a role below
 * `minimumRole`, so the existence of a venue is not revealed to outsiders.
 */
export async function requireMember(
  venueId: string,
  minimumRole: MemberRole = "staff",
): Promise<MemberContext> {
  const session = await requireSession();
  const membership = await findMembership(session.userId, venueId);
  if (!membership || !roleAtLeast(membership.member.role, minimumRole)) {
    notFound();
  }
  return { session, ...membership };
}

/** Starts a browser session for the user and sets the cookie. */
export async function createSession(userId: string): Promise<void> {
  const token = newToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await db.insert(sessions).values({ userId, tokenHash: hashToken(token), expiresAt });

  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProduction,
    path: "/",
    expires: expiresAt,
  });
}

/** Ends the current browser session. */
export async function destroySession(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) {
    await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
  }
  store.delete(SESSION_COOKIE);
}
