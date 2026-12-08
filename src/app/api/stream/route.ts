import type { NextRequest } from "next/server";
import { PORTALS } from "@/lib/portals";
import { getSession, refreshSession, type AppName } from "@/server/auth";
import { subscribe, type StampedEvent } from "@/server/bus";
import { errorResponse } from "@/server/http";
import { AppError, notFound, unauthorized } from "@/server/errors";
import { driveBranch, pickupBranch, readDriveGuest } from "@/server/drive";
import { isDriveGuest } from "@/server/orders";
import { getTableByToken } from "@/server/tables";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { branches } from "@/db/schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HEARTBEAT_MS = 20_000;

type Filter = (e: StampedEvent) => StampedEvent | Record<string, unknown> | null | Promise<StampedEvent | Record<string, unknown> | null>;

/**
 * GET /api/stream?table=<token>              customer: events for that table only (sanitized)
 * GET /api/stream?drive=<token>              customer at the drive-thru: their own order only
 * GET /api/stream?board=<token>              the drive-thru numbers screen: that something changed
 * GET /api/stream?pickup=<token>             customer who ordered ahead: their own order only
 * GET /api/stream?app=waiter|pos|admin|stock[&branch=<id>]   staff: events for the session's branch
 *
 * Server-Sent Events. Each message: `id`, `event: <type>`, `data: <json>`.
 * A comment heartbeat is sent every 20s. On reconnect, clients should refetch their data
 * (events are not replayed).
 */
export async function GET(req: NextRequest) {
  let filter: Filter;
  let hello: Record<string, unknown>;
  /** Still allowed to listen? Asked on every heartbeat, so a stopped account doesn't keep its stream. */
  let alive: () => Promise<boolean>;
  try {
    ({ filter, hello, alive } = await resolveFilter(req));
  } catch (err) {
    return errorResponse(err);
  }

  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };
      send(`retry: 3000\nevent: ready\ndata: ${JSON.stringify(hello)}\n\n`);
      const unsubscribe = subscribe((event) => {
        const deliver = (out: StampedEvent | Record<string, unknown> | null) => {
          if (out) send(`id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(out)}\n\n`);
        };
        const out = filter(event);
        if (out instanceof Promise) out.then(deliver, () => {});
        else deliver(out);
      });
      const heartbeat = setInterval(() => {
        send(`: ping ${Date.now()}\n\n`);
        alive().then((ok) => ok || cleanup(), () => {});
      }, HEARTBEAT_MS);
      cleanup = () => {
        clearInterval(heartbeat);
        unsubscribe();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      req.signal.addEventListener("abort", () => cleanup(), { once: true });
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

async function resolveFilter(req: NextRequest): Promise<{ filter: Filter; hello: Record<string, unknown>; alive: () => Promise<boolean> }> {
  const params = req.nextUrl.searchParams;
  const token = params.get("table");

  if (token) {
    const table = await getTableByToken(token);
    if (!table || !table.active) throw notFound("table");
    const filter: Filter = (e) => {
      if (e.type === "menu.updated") return e.branchId === null || e.branchId === table.branchId ? { type: e.type, id: e.id, at: e.at } : null;
      if ((e.type.startsWith("order.") || e.type.startsWith("call.") || e.type.startsWith("table.")) && "tableId" in e && e.tableId === table.id) {
        // Customers get a minimal payload: what changed, not who or how much was paid by whom.
        const out: Record<string, unknown> = { type: e.type, id: e.id, at: e.at };
        for (const key of ["orderId", "number", "status", "paymentStatus", "reason", "round", "callId", "kind"] as const) {
          if (key in e) out[key] = (e as Record<string, unknown>)[key];
        }
        return out;
      }
      return null;
    };
    return { filter, hello: { scope: "table", tableId: table.id, branchId: table.branchId }, alive: async () => true };
  }

  const driveToken = params.get("drive") ?? params.get("board") ?? params.get("pickup");
  if (driveToken) {
    const branch = params.has("pickup") ? await pickupBranch(driveToken) : await driveBranch(driveToken);
    const guest = params.has("drive") || params.has("pickup") ? await readDriveGuest(branch.id) : null;
    const board = params.has("board");
    const pickup = params.has("pickup");
    const mine = new Map<string, Promise<boolean>>();
    const filter: Filter = (e) => {
      const plain = { type: e.type, id: e.id, at: e.at };
      if (e.type === "menu.updated") return !board && (e.branchId === null || e.branchId === branch.id) ? plain : null;
      if (!("branchId" in e) || e.branchId !== branch.id) return null;
      if (e.type === "drive.updated") return { ...plain, open: e.open };
      // A pickup phone follows its own order, which has no drive-thru number; the drive-thru ones need it.
      if (!(e.type === "order.created" || e.type === "order.updated" || e.type === "order.paid") || (!pickup && e.driveNumber === undefined)) return null;
      if (board) return plain;
      if (!guest) return null;
      const out = { ...plain, orderId: e.orderId, number: e.number, status: e.status, paymentStatus: e.paymentStatus, ...("reason" in e ? { reason: e.reason } : {}) };
      let own = mine.get(e.orderId);
      if (!own) mine.set(e.orderId, (own = isDriveGuest(e.orderId, guest)));
      return own.then((yes) => (yes ? out : null));
    };
    return { filter, hello: { scope: board ? "board" : "drive", branchId: branch.id }, alive: async () => true };
  }

  const app = params.get("app") as AppName | null;
  if (!app || !PORTALS.includes(app)) throw new AppError("invalid_input", 422, "Pass ?table=<token> or ?app=<portal>");
  const session = await getSession(app);
  if (!session) throw unauthorized();

  let branchId: number | null = session.branchId;
  if (branchId === null && params.get("branch")) {
    const b = Number(params.get("branch"));
    if (Number.isInteger(b) && b > 0) branchId = b;
  }
  const role = session.role;
  // Every branch orders from the central bakery and sees its stock: let its stock changes through to branch screens.
  const kitchens = new Set((await db.select({ id: branches.id }).from(branches).where(eq(branches.kind, "kitchen"))).map((b) => b.id));
  const allowed = (type: StampedEvent["type"]) => {
    if (role === "owner" || role === "manager") return true;
    // Baristas log the fridge readings: they get readings and alerts, not the rest of the inventory.
    if (role === "barista" && (type === "stock.alert" || type === "stock.temp")) return true;
    // Inventory events: the /stock app and kitchen (bakery) staff.
    if (type.startsWith("stock.")) return role === "stock" || role === "kitchen";
    if (role === "barista") return type.startsWith("order.") || type === "menu.updated";
    if (role === "kitchen" || role === "stock") return type === "menu.updated";
    if (type.startsWith("order.") || type.startsWith("call.") || type.startsWith("table.") || type === "menu.updated") return true;
    return role === "cashier" && (type.startsWith("shift.") || type === "drive.updated");
  };
  const filter: Filter = (e) => {
    // Their own request, whichever branch it went to.
    if (e.type === "hr.request" && e.staffId === session.staffId) return e;
    if (!allowed(e.type)) return null;
    if (e.type === "stock.changed" && kitchens.has(e.branchId)) return e;
    if (branchId === null || e.branchId === null || e.branchId === branchId) return e;
    return null;
  };
  return { filter, hello: { scope: "staff", app, role, branchId }, alive: async () => (await refreshSession(session)) !== null };
}
