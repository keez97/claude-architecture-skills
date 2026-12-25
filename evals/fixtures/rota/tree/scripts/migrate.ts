import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

import { env } from "../src/lib/env";

/** Applies the SQL migrations in src/db/migrations that have not been run yet. */
async function main() {
  // A single connection: migrations run one at a time, in order.
  const client = postgres(env.DATABASE_URL, { max: 1 });
  await migrate(drizzle(client), { migrationsFolder: "./src/db/migrations" });
  await client.end();
  console.log("Migrations applied.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
