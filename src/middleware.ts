import { NextResponse, type NextRequest } from "next/server";

/**
 * Host routing stub for production:
 *   menu.<domain>  -> customer menu, QR tables, waiter, admin   ("/" shows /menu)
 *   pos.<domain>   -> POS                                        ("/" shows /pos)
 * Disabled on localhost / 127.0.0.1 and unless HOST_ROUTING=on, so everything works under
 * paths on http://localhost:3410 during development.
 */
const MENU_PATHS = ["/menu", "/t/", "/d/", "/p/", "/r/", "/pay/", "/waiter", "/bar", "/admin", "/manager", "/stock", "/bakery", "/legal", "/receive/", "/slip/"];
const POS_PATHS = ["/pos"];
const SHARED_PATHS = ["/api/", "/iclock/", "/_next/", "/uploads/", "/animations/", "/media/","/cafeflow-", "/favicon", "/.well-known/"];

export function middleware(req: NextRequest) {
  if (process.env.HOST_ROUTING !== "on") return NextResponse.next();
  const host = (req.headers.get("host") ?? "").toLowerCase();
  if (host.startsWith("localhost") || host.startsWith("127.0.0.1")) return NextResponse.next();

  const { pathname } = req.nextUrl;
  if (SHARED_PATHS.some((p) => pathname.startsWith(p))) return NextResponse.next();

  const app = host.startsWith("pos.") ? "pos" : host.startsWith("menu.") ? "menu" : null;
  if (!app) return NextResponse.next();

  if (pathname === "/") {
    return NextResponse.rewrite(new URL(app === "pos" ? "/pos" : "/menu", req.url));
  }
  const allowed = app === "pos" ? POS_PATHS : MENU_PATHS;
  if (!allowed.some((p) => pathname === p.replace(/\/$/, "") || pathname.startsWith(p))) {
    return NextResponse.rewrite(new URL("/404", req.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
