import { createHmac, randomBytes } from "node:crypto";

import { env } from "../env";

/** A random token to hand to a browser, a phone or an invited person. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * Tokens are stored as a keyed hash, so a copy of the database does not hold
 * anything that can be presented as a session.
 */
export function hashToken(token: string): string {
  return createHmac("sha256", env.SESSION_SECRET).update(token).digest("hex");
}
