import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";

let cached: Promise<string | null> | undefined;

/** The id of the build this server runs (changes on every deploy). */
export function buildId(): Promise<string | null> {
  cached ??= readFile(path.join(process.cwd(), process.env.NEXT_DIST_DIR || ".next", "BUILD_ID"), "utf8")
    .then((s) => s.trim())
    .catch(() => null);
  return cached;
}
