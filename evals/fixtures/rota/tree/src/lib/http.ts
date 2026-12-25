import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";
import type { ZodError } from "zod";

import { env } from "./env";

/** The error body every `/api/v1` handler returns. */
export interface Problem {
  error: {
    code: string;
    message: string;
    fields?: Record<string, string[]>;
  };
}

export function json<T>(data: T, status = 200): NextResponse<T> {
  return NextResponse.json(data, { status });
}

export function problem(
  status: number,
  code: string,
  message: string,
  fields?: Record<string, string[]>,
): NextResponse<Problem> {
  return NextResponse.json({ error: { code, message, fields } }, { status });
}

export const unauthorized = () => problem(401, "unauthorized", "Sign in to continue.");
export const forbidden = () => problem(403, "forbidden", "You do not have access to this venue.");
export const notFound = (what = "Resource") => problem(404, "not_found", `${what} not found.`);

export function validationProblem(error: ZodError): NextResponse<Problem> {
  const fields: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "body";
    (fields[key] ??= []).push(issue.message);
  }
  return problem(422, "invalid", "The request was not valid.", fields);
}

/** Reads a JSON body, returning null when there is none or it does not parse. */
export async function readJson(request: Request): Promise<unknown | null> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  if (scheme?.toLowerCase() !== "bearer" || !token) return null;
  return token;
}

/**
 * True when the request carries the cron secret. Vercel sends it as a bearer
 * token on every scheduled invocation.
 */
export function isCronRequest(request: Request): boolean {
  const token = bearerToken(request);
  if (!token) return false;
  const given = Buffer.from(token);
  const expected = Buffer.from(env.CRON_SECRET);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
