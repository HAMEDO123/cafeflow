/**
 * Applies the SQL migrations in ./drizzle to DATABASE_URL.
 *   npm run db:migrate
 */
import path from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "./index";

export async function runMigrations(url: string) {
  const { db, pool } = createDb(url);
  try {
    await migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  } finally {
    await pool.end();
  }
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  await runMigrations(url);
  console.log("Migrations applied.");
}

const isCli = process.argv[1] && /migrate\.ts$/.test(process.argv[1]);
if (isCli) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
