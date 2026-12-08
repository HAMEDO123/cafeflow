#!/usr/bin/env node
/**
 * Runs the CafeFlow system in production mode on port 3410 (used by the .bat files at the repo root).
 *
 *   node scripts/cafeflow.mjs start [--no-open]   Postgres up, migrations, build if needed, next start, open the launcher
 *   node scripts/cafeflow.mjs stop                 stop the server on 3410 (Postgres keeps running)
 *   node scripts/cafeflow.mjs reset --yes [--no-open]   stop, reseed the demo data, start again
 *   node scripts/cafeflow.mjs status               print the health of the running server
 *   node scripts/cafeflow.mjs restart              restart the server on the current build (no build, no migrations)
 *   node scripts/cafeflow.mjs build                force a production build (stops the server first)
 *
 * Safe to run repeatedly: a healthy production server on the current build is reused.
 * The server log is logs/cafeflow-server.log.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 3410;
const BASE = `http://127.0.0.1:${PORT}`;
const CONTAINER = "cafeflow-pg";
const LOG_DIR = path.join(ROOT, "logs");
const LOG_FILE = path.join(LOG_DIR, "cafeflow-server.log");
const PID_FILE = path.join(LOG_DIR, "cafeflow-server.pid");
const STAMP_FILE = path.join(ROOT, ".next", "cafeflow-build.json");
const NEXT_BIN = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");
const TSX_BIN = path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const IS_WIN = process.platform === "win32";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (msg) => console.log(`[cafeflow] ${msg}`);
class Fail extends Error {}

// ---------------------------------------------------------------------------------------------
// Environment

function loadEnv() {
  const file = path.join(ROOT, ".env.local");
  if (!fs.existsSync(file)) throw new Fail(".env.local is missing. Copy .env.example to .env.local and fill it in.");
  const env = {};
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  if (!env.DATABASE_URL) throw new Fail("DATABASE_URL is not set in .env.local");
  return env;
}

function checkInstall() {
  if (!fs.existsSync(NEXT_BIN) || !fs.existsSync(TSX_BIN)) {
    say("Installing packages (first run)...");
    const r = spawnSync(IS_WIN ? "npm.cmd" : "npm", ["install"], { cwd: ROOT, stdio: "inherit", shell: IS_WIN });
    if (r.status !== 0) throw new Fail("npm install failed");
  }
}

// ---------------------------------------------------------------------------------------------
// Docker + Postgres

function docker(args, opts = {}) {
  return spawnSync("docker", args, { encoding: "utf8", windowsHide: true, ...opts });
}

async function ensureDocker() {
  if (docker(["info", "--format", "{{.ServerVersion}}"]).status === 0) return;
  const desktop = "C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe";
  if (IS_WIN && fs.existsSync(desktop)) {
    say("Docker isn't running. Starting Docker Desktop (this can take a minute)...");
    spawn(desktop, [], { detached: true, stdio: "ignore" }).unref();
  } else {
    throw new Fail("Docker isn't running. Start Docker Desktop and try again.");
  }
  for (let i = 0; i < 90; i++) {
    await sleep(2000);
    if (docker(["info", "--format", "{{.ServerVersion}}"]).status === 0) return;
  }
  throw new Fail("Docker didn't start within 3 minutes. Start Docker Desktop and try again.");
}

async function ensurePostgres(env) {
  await ensureDocker();
  const inspect = docker(["inspect", "-f", "{{.State.Running}}", CONTAINER]);
  if (inspect.status !== 0) {
    say(`Creating the ${CONTAINER} database container (first run)...`);
    const r = docker(
      ["run", "-d", "--name", CONTAINER, "--restart", "unless-stopped", "-e", "POSTGRES_DB=cafeflow", "-e", "POSTGRES_USER=cafeflow", "-e", "POSTGRES_PASSWORD=cafeflow", "-p", "127.0.0.1:5441:5432", "-v", "cafeflow-pg-data:/var/lib/postgresql/data", "postgres:16"],
      { stdio: "inherit" },
    );
    if (r.status !== 0) throw new Fail(`Could not create the ${CONTAINER} container`);
  } else if (inspect.stdout.trim() !== "true") {
    say(`Starting ${CONTAINER}...`);
    const r = docker(["start", CONTAINER]);
    if (r.status !== 0) throw new Fail(`docker start ${CONTAINER} failed: ${r.stderr}`);
  }
  await waitForPostgres(env.DATABASE_URL);
}

async function waitForPostgres(url) {
  const require = createRequire(path.join(ROOT, "package.json"));
  const { Client } = require("pg");
  const deadline = Date.now() + 90_000;
  let last;
  while (Date.now() < deadline) {
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 3000 });
    try {
      await client.connect();
      await client.query("select 1");
      await client.end();
      say("Postgres is accepting connections.");
      return;
    } catch (err) {
      last = err;
      await client.end().catch(() => {});
      await sleep(1000);
    }
  }
  throw new Fail(`Postgres didn't accept connections within 90 s (${last?.message ?? "unknown error"})`);
}

async function databaseIsEmpty(url) {
  const require = createRequire(path.join(ROOT, "package.json"));
  const { Client } = require("pg");
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query("select count(*)::int as n from branches");
    return rows[0].n === 0;
  } finally {
    await client.end();
  }
}

function runTsx(script, label) {
  say(label);
  const r = spawnSync(process.execPath, [TSX_BIN, "--env-file=.env.local", script], { cwd: ROOT, stdio: "inherit", windowsHide: true });
  if (r.status !== 0) throw new Fail(`${label.replace(/\.+$/, "")} failed`);
}

const migrate = () => runTsx("src/db/migrate.ts", "Applying pending migrations...");
const seed = () => runTsx("src/db/seed.ts", "Reseeding the demo data...");

// ---------------------------------------------------------------------------------------------
// Build

function gitHead() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

const BUILD_INPUTS = ["src", "next.config.ts", "package.json", "package-lock.json", "tsconfig.json", "postcss.config.mjs", "public/cafeflow-icon-512.png", "public/cafeflow-logo.png"];

/** Newest modification time among the files that go into the build (public/uploads and public/animations are served from disk, so they don't count). */
function newestSourceMtime() {
  let newest = 0;
  const walk = (p) => {
    let st;
    try {
      st = fs.statSync(p);
    } catch {
      return;
    }
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(p)) walk(path.join(p, name));
    } else if (st.mtimeMs > newest) newest = st.mtimeMs;
  };
  for (const rel of BUILD_INPUTS) walk(path.join(ROOT, rel));
  return newest;
}

function buildReason() {
  if (!fs.existsSync(path.join(ROOT, ".next", "BUILD_ID"))) return "there is no production build yet";
  if (!fs.existsSync(STAMP_FILE)) return "the build has no stamp (it may be a dev build)";
  let stamp;
  try {
    stamp = JSON.parse(fs.readFileSync(STAMP_FILE, "utf8"));
  } catch {
    return "the build stamp is unreadable";
  }
  if (stamp.buildId !== readBuildId()) return "the build changed since it was stamped";
  const head = gitHead();
  if (head && stamp.head !== head) return "there are new commits since the last build";
  if (newestSourceMtime() > stamp.sourceMtime) return "source files changed since the last build";
  return null;
}

function readBuildId() {
  try {
    return fs.readFileSync(path.join(ROOT, ".next", "BUILD_ID"), "utf8").trim();
  } catch {
    return null;
  }
}

function build() {
  say("Building the production version (about 1-2 minutes)...");
  const r = spawnSync(process.execPath, [NEXT_BIN, "build"], {
    cwd: ROOT,
    stdio: "inherit",
    windowsHide: true,
    env: { ...process.env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" },
  });
  if (r.status !== 0) throw new Fail("next build failed (see the output above)");
  // Measured after the build: next build may touch tsconfig.json itself.
  const sourceMtime = newestSourceMtime();
  fs.writeFileSync(STAMP_FILE, JSON.stringify({ head: gitHead(), buildId: readBuildId(), sourceMtime, builtAt: new Date().toISOString() }, null, 2));
  say("Build finished.");
}

// ---------------------------------------------------------------------------------------------
// Server process

async function health() {
  try {
    const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(4000) });
    const body = await res.json().catch(() => null);
    return body && body.app === "cafeflow" ? { ...body, status: res.status } : { foreign: true, status: res.status };
  } catch {
    return null;
  }
}

function listeningPids() {
  try {
    if (IS_WIN) {
      const out = execFileSync("netstat", ["-ano", "-p", "tcp"], { encoding: "utf8", windowsHide: true });
      const pids = new Set();
      for (const line of out.split(/\r?\n/)) {
        const cols = line.trim().split(/\s+/);
        if (cols.length >= 5 && /LISTEN/i.test(cols[3]) && cols[1].endsWith(`:${PORT}`)) pids.add(Number(cols[4]));
      }
      return [...pids].filter((p) => p > 0);
    }
    const out = execFileSync("lsof", ["-ti", `tcp:${PORT}`, "-sTCP:LISTEN"], { encoding: "utf8" });
    return out.split(/\s+/).filter(Boolean).map(Number);
  } catch {
    return [];
  }
}

function processName(pid) {
  try {
    if (IS_WIN) {
      const out = execFileSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8", windowsHide: true });
      return (/^"([^"]+)"/.exec(out.trim()) ?? [])[1]?.toLowerCase() ?? "";
    }
    return execFileSync("ps", ["-p", String(pid), "-o", "comm="], { encoding: "utf8" }).trim().toLowerCase();
  } catch {
    return "";
  }
}

function killTree(pid) {
  if (IS_WIN) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  else {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      /* gone */
    }
  }
}

async function stopServer({ quiet = false } = {}) {
  const pids = new Set(listeningPids());
  if (fs.existsSync(PID_FILE)) {
    const p = Number(fs.readFileSync(PID_FILE, "utf8").trim());
    if (p > 0 && processName(p).startsWith("node")) pids.add(p);
  }
  if (!pids.size) {
    if (!quiet) say(`Nothing is running on port ${PORT}.`);
    fs.rmSync(PID_FILE, { force: true });
    return false;
  }
  for (const pid of pids) {
    const name = processName(pid);
    if (name && !name.startsWith("node")) throw new Fail(`Port ${PORT} is used by another program (${name}, PID ${pid}). Close it and try again.`);
    say(`Stopping the server (PID ${pid})...`);
    killTree(pid);
  }
  for (let i = 0; i < 40 && listeningPids().length; i++) await sleep(250);
  if (listeningPids().length) throw new Fail(`Could not stop the process on port ${PORT}.`);
  fs.rmSync(PID_FILE, { force: true });
  say("Server stopped.");
  return true;
}

async function startServer() {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  try {
    if (fs.statSync(LOG_FILE).size > 5 * 1024 * 1024) fs.renameSync(LOG_FILE, `${LOG_FILE}.old`);
  } catch {
    /* no log yet */
  }
  const fd = fs.openSync(LOG_FILE, "a");
  fs.writeSync(fd, `\n===== ${new Date().toISOString()} next start -p ${PORT} =====\n`);
  const child = spawn(process.execPath, [NEXT_BIN, "start", "-p", String(PORT)], {
    cwd: ROOT,
    detached: true,
    windowsHide: true,
    stdio: ["ignore", fd, fd],
    env: { ...process.env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" },
  });
  child.unref();
  fs.closeSync(fd);
  fs.writeFileSync(PID_FILE, String(child.pid));
  say(`Starting the server in the background (PID ${child.pid}, log: logs\\cafeflow-server.log)...`);
  for (let i = 0; i < 120; i++) {
    await sleep(500);
    const h = await health();
    if (h && !h.foreign && h.mode === "production") return h;
    if (child.exitCode !== null) break;
  }
  throw new Fail(`The server didn't come up. Last lines of the log:\n${tail(LOG_FILE, 25)}`);
}

function tail(file, n) {
  try {
    return fs.readFileSync(file, "utf8").split(/\r?\n/).slice(-n).join("\n");
  } catch {
    return "(no log)";
  }
}

function openBrowser(url) {
  if (IS_WIN) spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  else spawn(process.platform === "darwin" ? "open" : "xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
}

// ---------------------------------------------------------------------------------------------
// Commands

async function start({ open }) {
  const env = loadEnv();
  checkInstall();
  await ensurePostgres(env);
  migrate();
  if (await databaseIsEmpty(env.DATABASE_URL)) {
    say("The database is empty (first run), loading the demo data once.");
    seed();
  }

  const reason = buildReason();
  const h = await health();
  const reusable = !reason && h && !h.foreign && h.mode === "production" && h.buildId === readBuildId();
  if (reusable) {
    say(`The server is already running and healthy (PID ${h.pid}). Reusing it.`);
  } else {
    if (h || listeningPids().length) {
      if (h?.foreign) say(`Port ${PORT} answers but it isn't the CafeFlow server.`);
      else if (h && h.mode !== "production") say("A development server is running on the port. Production replaces it.");
      else if (reason) say(`Restarting: ${reason}.`);
      await stopServer({ quiet: true });
    }
    if (reason) {
      say(`Build needed: ${reason}.`);
      build();
    }
    const up = await startServer();
    say(`Server is up (PID ${up.pid}, database ${up.db ? "connected" : "NOT connected"}).`);
  }
  const url = `http://localhost:${PORT}/`;
  say(`CafeFlow is running at ${url}`);
  if (open) openBrowser(url);
}

async function reset({ yes, open }) {
  if (!yes) throw new Fail("reset wipes all orders, shifts and stock changes. Run it with --yes (reset-demo-data.bat asks first).");
  const env = loadEnv();
  checkInstall();
  await stopServer({ quiet: true });
  await ensurePostgres(env);
  migrate();
  seed();
  say("Demo data reloaded.");
  await start({ open });
}

async function status() {
  const h = await health();
  if (!h) say(`Nothing answers on port ${PORT}.`);
  else if (h.foreign) say(`Port ${PORT} answers (HTTP ${h.status}) but it isn't the CafeFlow server.`);
  else say(`CafeFlow ${h.mode} server, PID ${h.pid}, build ${h.buildId}, database ${h.db ? "connected" : "NOT connected"}, up ${h.uptime} s.`);
  const reason = buildReason();
  say(reason ? `A rebuild is due: ${reason}.` : "The build is up to date.");
}

async function main() {
  const [cmd = "start", ...rest] = process.argv.slice(2);
  const open = !rest.includes("--no-open");
  const yes = rest.includes("--yes");
  if (cmd === "start") return start({ open });
  if (cmd === "stop") return void (await stopServer());
  if (cmd === "reset") return reset({ yes, open });
  if (cmd === "status") return status();
  if (cmd === "restart") {
    await stopServer({ quiet: true });
    const up = await startServer();
    return say(`Server restarted (PID ${up.pid}).`);
  }
  if (cmd === "build") {
    checkInstall();
    await stopServer({ quiet: true });
    return build();
  }
  throw new Fail(`Unknown command "${cmd}". Use start, stop, restart, reset, status or build.`);
}

main().catch((err) => {
  console.error(`\n[cafeflow] ERROR: ${err instanceof Fail ? err.message : err?.stack || err}`);
  process.exit(1);
});
