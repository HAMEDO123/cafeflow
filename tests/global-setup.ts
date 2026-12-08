/**
 * Creates/migrates/seeds the cafeflow_test database once per `npm test` run.
 * Integration tests never touch the dev database.
 */
import { Client } from "pg";

export default async function setup() {
  if (!process.env.TEST_DATABASE_URL) process.loadEnvFile(".env.local");
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) throw new Error("TEST_DATABASE_URL is not set (.env.local)");
  const dbName = new URL(testUrl).pathname.slice(1);
  if (!/^[a-z0-9_]+$/.test(dbName) || !dbName.includes("test")) throw new Error(`Refusing to use ${dbName} as the test database`);

  const admin = new Client({ connectionString: testUrl.replace(/\/[^/]+$/, "/postgres") });
  await admin.connect();
  const exists = await admin.query("select 1 from pg_database where datname = $1", [dbName]);
  if (exists.rowCount === 0) await admin.query(`create database ${dbName}`);
  await admin.end();

  const { runMigrations } = await import("../src/db/migrate");
  await runMigrations(testUrl);
  const { createDb } = await import("../src/db/index");
  const { seed } = await import("../src/db/seed");
  const { db, pool } = createDb(testUrl);
  await seed(db);
  await pool.end();
}
