import "server-only";
import path from "node:path";

/**
 * Files that are added to public/ while the server runs (admin photo uploads, status clips,
 * realistic photos). `next start` only serves the public files it saw when it started, so these
 * folders are served from disk by the /media route (src/app/media/[...path]/route.ts) instead.
 * next.config.ts rewrites /uploads/* and /animations/* there, so the stored URLs stay the same.
 */
export const MEDIA_ROOTS = ["uploads", "animations"] as const;

export const MEDIA_TYPES: Record<string, string> = {
  webp: "image/webp",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  avif: "image/avif",
  gif: "image/gif",
  mp4: "video/mp4",
  webm: "video/webm",
};

export type MediaTarget = { file: string; type: string };

/**
 * Maps URL segments (["uploads", "menu", "x.webp"]) to an absolute file under public/.
 * Returns null for anything outside the allowed folders, hidden names, traversal attempts or an
 * unknown extension (so README.md and the like are never served).
 */
export function resolveMediaPath(segments: string[], publicDir = path.join(process.cwd(), "public")): MediaTarget | null {
  if (segments.length < 2) return null;
  const [root] = segments;
  if (!(MEDIA_ROOTS as readonly string[]).includes(root)) return null;
  for (const s of segments) {
    if (!s || s === "." || s === ".." || s.startsWith(".") || /[\\/:\0]/.test(s)) return null;
  }
  const ext = path.extname(segments[segments.length - 1]).slice(1).toLowerCase();
  const type = MEDIA_TYPES[ext];
  if (!type) return null;
  const base = path.resolve(publicDir, root);
  const file = path.resolve(base, ...segments.slice(1));
  if (!file.startsWith(base + path.sep)) return null;
  return { file, type };
}

/** Parses a single "bytes=a-b" range against a file size; null = serve the whole file, "invalid" = 416. */
export function parseRange(header: string | null, size: number): { start: number; end: number } | null | "invalid" {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let start: number;
  let end: number;
  if (m[1] === "") {
    const suffix = Number(m[2]);
    if (suffix === 0) return "invalid";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start > end || start >= size) return "invalid";
  return { start, end };
}
