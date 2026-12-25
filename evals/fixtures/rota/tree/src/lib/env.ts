import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1).default("postgres://rota:rota@localhost:5432/rota"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  SESSION_SECRET: z.string().min(8).default("local-dev-session-secret"),
  MAILBARROW_API_URL: z.string().url().default("https://api.mailbarrow.example/v1"),
  MAILBARROW_API_KEY: z.string().optional(),
  MAIL_FROM: z.string().default("Rota <hello@rota.example>"),
  CRON_SECRET: z.string().min(8).default("local-dev-cron-secret"),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const names = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
  throw new Error(`Invalid environment configuration: ${names}`);
}

export const env = parsed.data;

export const isProduction = env.NODE_ENV === "production";

/** Absolute URL for a path within the app, for links in emails. */
export function appUrl(path: string): string {
  return new URL(path, env.APP_URL).toString();
}
