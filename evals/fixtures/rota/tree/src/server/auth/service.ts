import { and, desc, eq, isNull, sql } from "drizzle-orm";

import { db } from "@/db";
import { apiTokens, users, type User } from "@/db/schema";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { hashToken, newToken } from "@/lib/auth/tokens";

/** The user for an email and password, or null when they do not match. */
export async function authenticate(email: string, password: string): Promise<User | null> {
  const [user] = await db
    .select()
    .from(users)
    .where(sql`lower(${users.email}) = ${email.toLowerCase()}`)
    .limit(1);
  if (!user) {
    // Spend the same time as a real check so the response does not reveal
    // which emails have accounts.
    await verifyPassword(password, "scrypt$00$00");
    return null;
  }
  return (await verifyPassword(password, user.passwordHash)) ? user : null;
}

/** Issues a bearer token for the mobile app. The token itself is returned once. */
export async function issueApiToken(userId: string, deviceName: string | null): Promise<string> {
  const token = newToken();
  await db.insert(apiTokens).values({ userId, tokenHash: hashToken(token), deviceName });
  return token;
}

/** Devices signed in to the user's account through the mobile app. */
export async function listDevices(userId: string) {
  return db
    .select({
      id: apiTokens.id,
      deviceName: apiTokens.deviceName,
      lastUsedAt: apiTokens.lastUsedAt,
      createdAt: apiTokens.createdAt,
    })
    .from(apiTokens)
    .where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
    .orderBy(desc(apiTokens.createdAt));
}

/** Signs one of the user's own devices out. */
export async function revokeDevice(userId: string, tokenId: string): Promise<void> {
  await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, userId)));
}

export async function getUser(userId: string): Promise<User | null> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  return user ?? null;
}

export async function updateProfile(userId: string, profile: { name: string; phone: string | null }): Promise<void> {
  await db.update(users).set(profile).where(eq(users.id, userId));
}

export type PasswordChange = { ok: true } | { ok: false; reason: "wrong_password" };

export async function changePassword(userId: string, current: string, next: string): Promise<PasswordChange> {
  const user = await getUser(userId);
  if (!user || !(await verifyPassword(current, user.passwordHash))) {
    return { ok: false, reason: "wrong_password" };
  }
  await db
    .update(users)
    .set({ passwordHash: await hashPassword(next) })
    .where(eq(users.id, userId));
  return { ok: true };
}
