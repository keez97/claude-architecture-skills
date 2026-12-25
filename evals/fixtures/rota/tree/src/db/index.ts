import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { env } from "@/lib/env";

import * as schema from "./schema";

// One client per server instance. In development the module is reloaded on
// every change, so the client is kept on globalThis to avoid opening a new
// pool each time.
const globalForDb = globalThis as unknown as { __rotaSql?: ReturnType<typeof postgres> };

const client =
  globalForDb.__rotaSql ??
  postgres(env.DATABASE_URL, {
    max: env.NODE_ENV === "production" ? 5 : 10,
    idle_timeout: 20,
    prepare: false,
  });

if (env.NODE_ENV !== "production") {
  globalForDb.__rotaSql = client;
}

export const db = drizzle(client, { schema });

export type Db = typeof db;
/** The transaction handle passed to the callback of `db.transaction`. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export { schema };
