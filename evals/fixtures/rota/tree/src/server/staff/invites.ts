import { and, eq, gt, isNull, sql } from "drizzle-orm";

import { db } from "@/db";
import { invites, users, venueMembers, venues, type Invite } from "@/db/schema";
import { hashPassword } from "@/lib/auth/password";
import { hashToken, newToken } from "@/lib/auth/tokens";
import { INVITE_DAYS } from "@/lib/constants";
import { appUrl } from "@/lib/env";
import { sendMail } from "@/lib/mail/client";
import { inviteEmail } from "@/lib/mail/templates";
import type { InviteInput } from "@/lib/validation/staff";

/**
 * Invites a person to a venue. Someone who already has an account is added
 * straight away; anyone else gets an email with a link to set a password.
 */
export async function inviteStaff(
  input: InviteInput,
  inviter: { userId: string; name: string },
): Promise<{ added: boolean }> {
  const [venue] = await db.select().from(venues).where(eq(venues.id, input.venueId)).limit(1);
  if (!venue) throw new Error("Venue not found");

  const [existingUser] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${input.email}`)
    .limit(1);

  if (existingUser) {
    await db
      .insert(venueMembers)
      .values({
        venueId: input.venueId,
        userId: existingUser.id,
        role: input.role,
        position: input.position,
        employmentType: input.employmentType,
        hourlyRate: input.hourlyRate,
      })
      .onConflictDoUpdate({
        target: [venueMembers.venueId, venueMembers.userId],
        set: { active: true, role: input.role, position: input.position },
      });
    return { added: true };
  }

  const token = newToken();
  await db.insert(invites).values({
    venueId: input.venueId,
    email: input.email,
    name: input.name,
    role: input.role,
    position: input.position,
    employmentType: input.employmentType,
    hourlyRate: input.hourlyRate,
    tokenHash: hashToken(token),
    invitedBy: inviter.userId,
    expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
  });

  const draft = inviteEmail({
    name: input.name.split(" ")[0] ?? input.name,
    venueName: venue.name,
    inviterName: inviter.name,
    url: appUrl(`/invite/${token}`),
    days: INVITE_DAYS,
  });
  await sendMail({ to: input.email, ...draft });
  return { added: false };
}

/** An invitation that can still be accepted, with the venue's name, or null. */
export async function findInvite(token: string): Promise<{ invite: Invite; venueName: string } | null> {
  const [row] = await db
    .select({ invite: invites, venueName: venues.name })
    .from(invites)
    .innerJoin(venues, eq(venues.id, invites.venueId))
    .where(
      and(
        eq(invites.tokenHash, hashToken(token)),
        isNull(invites.acceptedAt),
        gt(invites.expiresAt, new Date()),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Creates the account and the membership for an invitation. Returns the new user's id. */
export async function acceptInvite(token: string, password: string): Promise<string | null> {
  const found = await findInvite(token);
  if (!found) return null;
  const { invite } = found;
  const passwordHash = await hashPassword(password);

  return db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({ email: invite.email, name: invite.name, passwordHash })
      .returning({ id: users.id });
    await tx.insert(venueMembers).values({
      venueId: invite.venueId,
      userId: user!.id,
      role: invite.role,
      position: invite.position,
      employmentType: invite.employmentType,
      hourlyRate: invite.hourlyRate,
    });
    await tx.update(invites).set({ acceptedAt: new Date() }).where(eq(invites.id, invite.id));
    return user!.id;
  });
}

/** Invitations for a venue that have not been accepted and have not run out. */
export async function listPendingInvites(venueId: string): Promise<Invite[]> {
  return db
    .select()
    .from(invites)
    .where(and(eq(invites.venueId, venueId), isNull(invites.acceptedAt), gt(invites.expiresAt, new Date())));
}
