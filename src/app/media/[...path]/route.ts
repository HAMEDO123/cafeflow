import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import type { NextRequest } from "next/server";
import { parseRange, resolveMediaPath } from "@/server/media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /media/uploads/... and /media/animations/... (reached through the /uploads/* and
 * /animations/* rewrites in next.config.ts): serves photos and clips straight from public/ on
 * disk, so files added after `next build` / `next start` (admin uploads, new clips, realistic
 * photos) work in production without a rebuild. Supports ETag/If-None-Match and byte ranges
 * (video seeking on Safari/iOS).
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return serve(req, (await ctx.params).path, true);
}

export async function HEAD(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return serve(req, (await ctx.params).path, false);
}

async function serve(req: NextRequest, segments: string[], withBody: boolean): Promise<Response> {
  const target = resolveMediaPath(segments.map(safeDecode));
  if (!target) return notFound();
  let info;
  try {
    info = await stat(target.file);
  } catch {
    return notFound();
  }
  if (!info.isFile()) return notFound();

  const etag = `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
  const isVideo = target.type.startsWith("video/");
  const headers = new Headers({
    "Content-Type": target.type,
    // Uploads get random names; seed photos and clips can be replaced in place, so revalidate
    // with the ETag after a short while instead of caching forever.
    // Clips are "private" so Cloudflare does not cache them: its cached copy (sent chunked, no
    // length) answers Range requests with a plain 200, and iOS Safari then refuses to play the
    // video. Uncached, the Range goes through to here and gets a proper 206.
    "Cache-Control": isVideo ? "private, max-age=300" : "public, max-age=600, stale-while-revalidate=86400",
    ETag: etag,
    "Last-Modified": info.mtime.toUTCString(),
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
  });

  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });

  const range = parseRange(req.headers.get("range"), info.size);
  if (range === "invalid") {
    headers.set("Content-Range", `bytes */${info.size}`);
    return new Response(null, { status: 416, headers });
  }
  const start = range?.start ?? 0;
  const end = range?.end ?? info.size - 1;
  headers.set("Content-Length", String(info.size === 0 ? 0 : end - start + 1));
  if (range) headers.set("Content-Range", `bytes ${start}-${end}/${info.size}`);
  const status = range ? 206 : 200;
  if (!withBody || info.size === 0) return new Response(null, { status, headers });

  const body = Readable.toWeb(createReadStream(target.file, { start, end })) as ReadableStream<Uint8Array>;
  return new Response(body, { status, headers });
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return "";
  }
}

function notFound() {
  return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
