import { json, problem, readJson, validationProblem } from "@/lib/http";
import { apiLoginInput } from "@/lib/validation/auth";
import { authenticate, issueApiToken } from "@/server/auth/service";
import { listVenuesForUser } from "@/server/venues/service";

/** Exchanges an email and password for a bearer token. */
export async function POST(request: Request) {
  const parsed = apiLoginInput.safeParse(await readJson(request));
  if (!parsed.success) return validationProblem(parsed.error);

  const user = await authenticate(parsed.data.email, parsed.data.password);
  if (!user) return problem(401, "bad_credentials", "That email and password do not match an account.");

  const token = await issueApiToken(user.id, parsed.data.deviceName ?? null);
  const memberships = await listVenuesForUser(user.id);

  return json({
    token,
    user: { id: user.id, name: user.name, email: user.email },
    venues: memberships.map((membership) => ({
      id: membership.venue.id,
      name: membership.venue.name,
      timezone: membership.venue.timezone,
      memberId: membership.memberId,
      role: membership.role,
    })),
  });
}
