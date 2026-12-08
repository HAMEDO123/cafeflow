import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;
/** A db handle or a transaction handle; server functions accept either. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;

export function createDb(url: string): { db: Db; pool: Pool } {
  const pool = new Pool({
    connectionString: url,
    max: 10,
    // Fail fast while Postgres is down or restarting instead of hanging requests forever.
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    keepAlive: true,
  });
  // When Postgres restarts, every idle client gets "terminating connection" and the pool emits
  // 'error'. Without a listener that would crash the whole server process. The broken client is
  // already removed from the pool; the next query opens a fresh connection, so just log it.
  pool.on("error", (err) => {
    console.warn(`[db] idle connection lost (${(err as { code?: string }).code ?? err.message}); the pool will reconnect`);
  });
  return { db: drizzle(pool, { schema, casing: "snake_case" }), pool };
}

// One pool per process, kept across dev hot reloads.
const globalForDb = globalThis as unknown as { __cafeflowDb?: { db: Db; pool: Pool } };

function getInstance() {
  if (!globalForDb.__cafeflowDb) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set (see .env.local)");
    globalForDb.__cafeflowDb = createDb(url);
  }
  return globalForDb.__cafeflowDb;
}

/** Lazily-connected shared database handle. */
export const db: Db = new Proxy({} as Db, {
  get(_target, prop) {
    const instance = getInstance().db;
    const value = Reflect.get(instance, prop, instance);
    return typeof value === "function" ? value.bind(instance) : value;
  },
});

export function getPool(): Pool {
  return getInstance().pool;
}

export { schema };
