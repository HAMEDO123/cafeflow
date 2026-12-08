"use client";

import { newRequestId } from "@/lib/request-id";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorMessage, errorsDict } from "@/i18n/dictionaries/errors";
import { menuDict } from "@/i18n/dictionaries/menu";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { api, ApiError } from "@/lib/api";
import { useEventStream, type StreamEvent } from "@/lib/use-event-stream";
import { BellIcon, RippleButton } from "./call-button";
import { CartSheet } from "./cart-sheet";
import { CartBar, CategoryChips, DrivePill, FeaturedGrid, MenuHeader, SearchBox, StoriesRow, TablePill, TrackPill } from "./menu-parts";
import {
  canQuickAdd,
  defaultSelection,
  indexProducts,
  normalizeSearch,
  rawStep,
  unitPrice,
  type GuestView,
  type Menu,
  type MenuProduct,
  type Selection,
  type TrackStep,
} from "./model";
import { OrderTracking } from "./order-tracking";
import { LegalFooter } from "@/components/legal/legal-footer";
import { PaySheet } from "./pay-sheet";
import { RateLastReminder } from "./rate-order";
import { GuestNameLine, GuestNamePopup, useGuestName } from "./guest-name";
import { ProductCard } from "./product-card";
import { ProductView } from "./product-view";
import { StatusAnimation, type AnimationFiles } from "./status-animation";
import { useCart } from "./use-cart";
import { useWhiteToast, WhiteToastProvider } from "./white-toast";

export type CustomerAppProps = {
  /** A table's QR, the branch's drive-thru QR, or just looking. */
  mode: "table" | "drive" | "pickup" | "browse" | "preview";
  token: string | null;
  initialMenu: Menu;
  initialView: GuestView | null;
  branch: { id: number; slug: string; nameAr: string; nameEn: string };
  branches?: { slug: string; nameAr: string; nameEn: string }[];
  taxRate: number;
  animations: AnimationFiles;
  /** Guests can pay the bill from the phone (a payment company is set up). */
  onlinePay?: boolean;
  /** Browsing a branch that takes orders ahead: where to order for pickup. */
  pickupUrl?: string | null;
};

export function CustomerApp(props: CustomerAppProps) {
  return (
    <WhiteToastProvider>
      <CustomerAppInner {...props} />
    </WhiteToastProvider>
  );
}

const CONFIRMED_HOLD_MS = 2600;

function CustomerAppInner({ mode, token, initialMenu, initialView, branch, branches, taxRate, animations, onlinePay = false, pickupUrl = null }: CustomerAppProps) {
  const t = useT(menuDict);
  const te = useT(errorsDict);
  const { locale } = useLocale();
  const toast = useWhiteToast();
  // Staff "View menu": looks exactly like a guest's table menu, to look at only (no cart, nothing sent).
  const preview = mode === "preview";
  const canOrder = mode !== "browse" && !!token;
  const asGuest = canOrder || preview;
  const drive = mode === "drive";
  /** Ordered ahead from a phone, collected at the counter: works like the drive-thru, without the car. */
  const pickup = mode === "pickup";
  const remote = drive || pickup;
  const base = `/api/${drive ? "d" : pickup ? "p" : "t"}/${token}`;

  const [menu, setMenu] = useState(initialMenu);
  const [view, setView] = useState<GuestView | null>(initialView);
  const [screen, setScreen] = useState<"menu" | "track">(initialView?.order ? "track" : "menu");
  const [query, setQuery] = useState("");
  const [openProduct, setOpenProduct] = useState<MenuProduct | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [badLineIds, setBadLineIds] = useState<string[]>([]);
  const [activeCat, setActiveCat] = useState<number | null>(initialMenu.categories[0]?.id ?? null);
  const [ringTick, setRingTick] = useState(0);
  const cart = useCart(canOrder ? `cafeflow-cart:${token}` : null);

  const products = useMemo(() => indexProducts(menu), [menu]);
  const order = view?.order ?? null;
  const tableLabel = preview ? "1" : (view?.table?.label ?? "");
  const driveOpen = !remote || !view || !("open" in view) || view.open;
  const mayAdd = !view || !("mayAdd" in view) || view.mayAdd;
  // The phone gets its drive-thru id on the first call; only then can it listen to its own order.
  const [known, setKnown] = useState(!remote);
  const [car, setCar] = useState("");
  const guest = useGuestName();
  const guestName = guest.name;
  const [nameOpen, setNameOpen] = useState(false);

  // --- live data -----------------------------------------------------------------------------
  const refetchMenu = useCallback(async () => {
    try {
      setMenu(await api<Menu>(`/api/menu?branch=${branch.id}`));
    } catch {
      /* keep the current menu */
    }
  }, [branch.id]);

  const viewRef = useRef(view);
  const lastStatusEvent = useRef<string | null>(null);
  const refetchView = useCallback(async () => {
    if (!token) return;
    try {
      const next = await api<GuestView>(base);
      const prev = viewRef.current;
      viewRef.current = next;
      const prevOrder = prev?.order;
      if (prevOrder && !next.order) {
        // Without the event (phone asleep), an order that was still waiting can only have been refused.
        const refused = lastStatusEvent.current === "cancelled" || (lastStatusEvent.current === null && prevOrder.status === "pending");
        toast.show(refused ? t(pickup ? "pickupRejected" : drive ? "driveRejected" : "orderRejected") : t(pickup ? "pickupDone" : drive ? "driveDone" : "orderClosed"), refused ? "error" : "success");
        setScreen("menu");
      } else if (prevOrder && next.order && prevOrder.id === next.order.id) {
        const newlyRejected = next.order.rounds.some((r) => r.status === "rejected" && prevOrder.rounds.find((p) => p.round === r.round)?.status === "pending");
        if (newlyRejected) toast.show(t("roundRejected"), "error");
        if (next.order.status === "ready" && prevOrder.status !== "ready") navigator.vibrate?.([80, 60, 80]);
      }
      setView(next);
    } catch {
      /* transient; the next event or reconnect refetches */
    }
  }, [token, base, drive, pickup, toast, t]);
  useEffect(() => {
    if (!remote) return;
    void refetchView().then(() => setKnown(true));
    try {
      setCar(localStorage.getItem("cafeflow-car") ?? "");
    } catch {
      /* typed again next time */
    }
    // once, when the page opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remote]);

  const debounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const scheduleViewRefetch = useCallback(() => {
    clearTimeout(debounce.current);
    debounce.current = setTimeout(refetchView, 120);
  }, [refetchView]);

  const streamStatus = useEventStream(canOrder && known ? `/api/stream?${drive ? "drive" : pickup ? "pickup" : "table"}=${token}` : null, {
    onEvent: (e: StreamEvent) => {
      if (e.type === "menu.updated") return void refetchMenu();
      if (typeof e.status === "string") lastStatusEvent.current = e.status;
      scheduleViewRefetch();
    },
    onReconnect: () => {
      refetchMenu();
      refetchView();
    },
  });

  // --- tracking step, with a short "confirmed" beat when a round is accepted live ------------------
  const raw: TrackStep = order ? rawStep(order) : 0;
  const [step, setStep] = useState<TrackStep>(raw);
  const prevRaw = useRef(raw);
  useEffect(() => {
    const before = prevRaw.current;
    prevRaw.current = raw;
    if (before === 0 && raw > 0) {
      setStep(1);
      const id = setTimeout(() => setStep(raw), CONFIRMED_HOLD_MS);
      return () => clearTimeout(id);
    }
    setStep(raw);
  }, [raw]);

  // --- cart actions --------------------------------------------------------------------------
  const { add: cartAdd, decrementProduct } = cart;
  const increment = useCallback(
    (p: MenuProduct) => {
      if (canQuickAdd(p)) cartAdd(p.id, defaultSelection(p));
      else setOpenProduct(p);
    },
    [cartAdd],
  );
  const decrement = useCallback((p: MenuProduct) => decrementProduct(p.id), [decrementProduct]);
  const openView = useCallback((p: MenuProduct) => setOpenProduct(p), []);
  const addFromView = useCallback(
    (p: MenuProduct, selection: Selection, qty: number, note: string) => {
      cartAdd(p.id, selection, qty, note);
      setOpenProduct(null);
      setRingTick((n) => n + 1);
    },
    [cartAdd],
  );

  const cartTotal = cart.lines.reduce((sum, l) => {
    const p = products.get(l.productId);
    return p ? sum + unitPrice(p, l) * l.qty : sum;
  }, 0);

  const sendId = useRef<{ body: string; id: string } | null>(null);
  const send = async () => {
    if (!token || sending || cart.lines.length === 0) return;
    const lines = cart.lines.filter((l) => products.has(l.productId));
    if (pickup && !guestName && !order) {
      toast.show(t("pickupNameNeeded"), "error");
      setNameOpen(true);
      return;
    }
    setSending(true);
    setBadLineIds([]);
    try {
      const body = {
          items: lines.map((l) => ({
            productId: l.productId,
            sizeId: l.sizeId,
            optionIds: l.optionIds,
            qty: l.qty,
            note: l.note || null,
            expectedUnitPrice: unitPrice(products.get(l.productId)!, l),
          })),
          note: cart.note.trim() || null,
          guestName: guestName || null,
          ...(drive ? { carInfo: car.trim() || null } : {}),
      };
      // Same cart sent again after a lost reply: the kitchen gets it once.
      const same = JSON.stringify(body);
      if (sendId.current?.body !== same) sendId.current = { body: same, id: newRequestId() };
      if (drive) {
        try {
          localStorage.setItem("cafeflow-car", car.trim());
        } catch {
          /* typed again next time */
        }
      }
      await api(`${base}/order`, { body: { ...body, requestId: sendId.current.id } });
      sendId.current = null;
      cart.clear();
      await refetchView();
      setCartOpen(false);
      setQuery("");
      goTrack();
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      const lineIndex = err instanceof ApiError && typeof err.details?.line === "number" ? err.details.line : -1;
      if (code === "drive_closed" || code === "drive_order_locked" || code === "pickup_closed" || code === "pickup_order_locked") {
        await refetchView();
        toast.show(errorMessage(te, err), "error");
      } else if (code === "table_busy") {
        await refetchView(); // shows the busy screen
      } else if (code === "price_changed") {
        await refetchMenu();
        toast.show(t("priceUpdated"), "error");
      } else if (lineIndex >= 0 && lines[lineIndex]) {
        setBadLineIds([lines[lineIndex].id]);
        refetchMenu();
        toast.show(errorMessage(te, err), "error");
      } else {
        toast.show(errorMessage(te, err), "error");
      }
    } finally {
      setSending(false);
    }
  };

  // --- paying from the phone ---------------------------------------------------------------------
  const [payOpen, setPayOpen] = useState(false);
  const startPay = async (tip: number) => {
    if (!token) return;
    try {
      const { url } = await api<{ id: string; url: string }>(`/api/t/${token}/pay`, { body: { tip } });
      window.location.assign(url);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "";
      toast.show(code === "round_pending" ? t("payWaitConfirm") : code === "nothing_due" ? t("payNothingDue") : code === "pay_unavailable" ? t("payUnavailable") : t("payFailed"), "error");
      setPayOpen(false);
      scheduleViewRefetch();
    }
  };
  // Back from the payment page: say how it went, then drop it from the address.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const paid = q.get("paid");
    if (!paid && !q.get("payfail")) return;
    window.history.replaceState(null, "", window.location.pathname);
    if (!paid) return void toast.show(t("payFailed"), "error");
    // The bank can take a few seconds after the card page: ask again while it is still open.
    let tries = 0;
    let timer: number | undefined;
    const check = () =>
      void api<{ status: string }>(`/api/pay/${paid}`)
        .then((p) => {
          if (p.status === "pending" && tries++ < 6) {
            if (tries === 1) toast.show(t("payPending"));
            timer = window.setTimeout(check, 5000);
            return;
          }
          toast.show(p.status === "paid" ? t("payDone") : t("payFailed"), p.status === "paid" ? "success" : "error");
          if (p.status === "paid") scheduleViewRefetch();
        })
        .catch(() => undefined);
    check();
    return () => window.clearTimeout(timer);
    // once, when the page opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const call = async (kind: "waiter" | "bill") => {
    if (preview) return void toast.show(t("previewNoSend"));
    if (!token) return;
    toast.show(kind === "waiter" ? t("waiterComing") : t("billComing"));
    try {
      await api(`/api/t/${token}/call`, { body: { kind } });
      scheduleViewRefetch();
    } catch {
      toast.show(t("callFailed"), "error");
    }
  };

  // --- screens & scrolling ---------------------------------------------------------------------
  const menuScroll = useRef(0);
  const goTrack = () => {
    menuScroll.current = window.scrollY;
    setScreen("track");
    window.scrollTo({ top: 0 });
  };
  const goMenu = () => {
    setScreen("menu");
    requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo({ top: menuScroll.current })));
  };

  const chipsRef = useRef<HTMLElement>(null);
  const sectionRefs = useRef(new Map<number, HTMLElement>());
  const spyLock = useRef(0);

  const jumpTo = useCallback((categoryId: number) => {
    const el = sectionRefs.current.get(categoryId);
    setActiveCat(categoryId);
    if (!el) return;
    spyLock.current = Date.now() + 900;
    const offset = (chipsRef.current?.offsetHeight ?? 60) + 6;
    const top = el.getBoundingClientRect().top + window.scrollY - offset;
    // Long jumps: snap most of the way instantly, then glide the last bit (a 10,000px smooth scroll feels slow).
    const far = Math.abs(top - window.scrollY) > window.innerHeight * 2.5;
    if (far) window.scrollTo({ top: top + (top > window.scrollY ? -1 : 1) * window.innerHeight * 0.6, behavior: "instant" });
    window.scrollTo({ top, behavior: "smooth" });
  }, []);

  const searching = query.trim().length > 0;

  // Scroll spy: the section crossing the band under the sticky chips is the active category.
  useEffect(() => {
    if (screen !== "menu" || searching) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (Date.now() < spyLock.current) return;
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        const id = Number(visible[0]?.target.getAttribute("data-cat"));
        if (id) setActiveCat(id);
      },
      { rootMargin: "-90px 0px -65% 0px" },
    );
    sectionRefs.current.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [screen, searching, menu]);

  const results = useMemo(() => {
    const q = normalizeSearch(query);
    if (!q) return [];
    const out: MenuProduct[] = [];
    for (const c of menu.categories)
      for (const p of c.products)
        if (normalizeSearch(`${p.nameAr} ${p.nameEn} ${p.descAr ?? ""} ${p.descEn ?? ""}`).includes(q)) out.push(p);
    return out;
  }, [query, menu]);

  const firstOrderImage = order?.items.map((i) => (i.productId ? products.get(i.productId)?.image : null)).find(Boolean) ?? null;
  const router = useRouter();

  // A warm hello on the first visit: ask their name (optional) once the menu is up.
  const askName = canOrder && guest.ask && screen === "menu" && !order && !view?.busy && !(remote && !driveOpen);
  useEffect(() => {
    if (!askName) return;
    const id = setTimeout(() => setNameOpen(true), 700);
    return () => clearTimeout(id);
  }, [askName]);

  // Another phone holds this table: no menu ordering, no tracking. Live: flips back when staff clear it.
  const branchName = pick(branch, "name", locale);
  if (canOrder && view?.busy) return <TableBusy label={tableLabel} branchName={branchName} branchSlug={branch.slug} animations={animations} />;

  if (remote && !driveOpen && !order) return <DriveClosed branchName={branchName} branchSlug={branch.slug} animations={animations} pickup={pickup} />;

  return (
    <div className="relative min-h-dvh overflow-x-clip">
      <AnimatePresence mode="wait" initial={false}>
        {screen === "track" && order && view ? (
          <motion.div
            key="track"
            initial={{ opacity: 0, x: locale === "ar" ? -30 : 30 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: locale === "ar" ? -30 : 30 }}
            transition={{ opacity: { duration: 0.3 }, x: { type: "spring", stiffness: 260, damping: 30 } }}
          >
            <OrderTracking
              order={order}
              tableLabel={tableLabel}
              drive={remote ? { number: (drive && order.driveNumber) || order.number, mayAdd: mayAdd && driveOpen } : null}
              pickup={pickup}
              branchName={branchName}
              step={step}
              openCalls={view.openCalls}
              animations={animations}
              fallbackImage={firstOrderImage}
              live={streamStatus !== "reconnecting"}
              onBack={goMenu}
              onAddMore={goMenu}
              onCall={call}
              onlinePay={onlinePay}
              onPay={() => setPayOpen(true)}
            />
            <PaySheet open={payOpen} due={Math.max(0, order.total - (order.paidTotal - order.refundedTotal))} onClose={() => setPayOpen(false)} onPay={startPay} />
          </motion.div>
        ) : (
          <motion.div
            key="menu"
            className="mx-auto max-w-[1600px] pb-32 min-[1200px]:px-6"
            initial={{ opacity: 0, x: locale === "ar" ? 30 : -30 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: locale === "ar" ? 30 : -30 }}
            transition={{ opacity: { duration: 0.3 }, x: { type: "spring", stiffness: 260, damping: 30 } }}
          >
            <MenuHeader>
              {drive ? (
                <DrivePill />
              ) : pickup ? (
                <DrivePill pickup />
              ) : asGuest ? (
                <>
                  <TablePill label={tableLabel} />
                  <RippleButton onClick={() => call("waiter")} active={view?.openCalls.some((c) => c.kind === "waiter")} className="px-3 text-[12px]">
                    <BellIcon />
                    <span className="whitespace-nowrap">{t("callWaiter")}</span>
                  </RippleButton>
                </>
              ) : (
                branches &&
                branches.length > 1 && (
                  <label className="relative">
                    <span className="sr-only">{t("chooseBranch")}</span>
                    <select
                      value={branch.slug}
                      onChange={(e) => router.push(`/menu?branch=${e.target.value}`)}
                      className="h-11 max-w-[170px] appearance-none truncate rounded-full border border-line-strong bg-transparent ps-3 pe-8 text-[12px] text-ink-2"
                    >
                      {branches.map((b) => (
                        <option key={b.slug} value={b.slug} className="bg-field">
                          {locale === "ar" ? b.nameAr : b.nameEn}
                        </option>
                      ))}
                    </select>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden>
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </label>
                )
              )}
            </MenuHeader>

            <div className="px-4 pt-2">
              {asGuest && (
                <p className="mb-1 text-[13px] font-bold text-season-ink" data-branch={branch.id}>
                  {t("atBranch", { branch: branchName })} · {drive ? t("drive") : pickup ? t("pickup") : t("tableLabel", { label: tableLabel })}
                </p>
              )}
              <h1 className="text-[clamp(26px,7.4vw,38px)] leading-tight font-bold tracking-[-0.5px]">{canOrder && guestName ? t("helloName", { name: guestName }) : t("pageTitle")}</h1>
              <p className="mt-1 text-[14px] text-ink-soft">{drive ? t("subtitleDrive") : pickup ? t("subtitlePickup") : asGuest ? t("subtitleTable") : t("subtitleBrowse")}</p>
              {canOrder && <GuestNameLine name={guestName} onEdit={() => setNameOpen(true)} />}
              {mode === "browse" && pickupUrl && (
                <a href={pickupUrl} className="mt-3 inline-flex h-12 items-center gap-2 rounded-full bg-action px-5 text-[15px] font-bold text-white" data-pickup-cta>
                  {t("pickupCta")}
                </a>
              )}
            </div>

            <SearchBox value={query} onChange={setQuery} />

            {searching ? (
              <section className="px-4 pt-5" aria-live="polite">
                <h2 className="mb-2.5 text-[19px] font-bold">{t("searchResults")}</h2>
                {results.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 py-10 text-center">
                    <StatusAnimation step="empty" files={animations} size={140} />
                    <p className="mt-2 text-[17px] font-bold">{t("noResults")}</p>
                    <p className="text-[14px] text-ink-2">{t("noResultsHint")}</p>
                  </div>
                ) : (
                  <Grid>
                    {results.map((p, i) => (
                      <ProductCard
                        key={p.id}
                        product={p}
                        index={i}
                        qty={cart.qtyByProduct.get(p.id) ?? 0}
                        onIncrement={canOrder ? increment : preview ? openView : null}
                        onDecrement={decrement}
                        onOpen={openView}
                      />
                    ))}
                  </Grid>
                )}
              </section>
            ) : (
              <>
                <StoriesRow categories={menu.categories} active={activeCat} onPick={jumpTo} />
                <CategoryChips ref={chipsRef} categories={menu.categories} active={activeCat} onPick={jumpTo} />
                {menu.categories.map((c) => (
                  <section
                    key={c.id}
                    data-cat={c.id}
                    ref={(el) => {
                      if (el) sectionRefs.current.set(c.id, el);
                      else sectionRefs.current.delete(c.id);
                    }}
                    aria-label={pick(c, "name", locale)}
                    className="px-4 pt-[18px]"
                  >
                    <h2 className="mb-2.5 text-[19px] font-bold">{pick(c, "name", locale)}</h2>
                    {/* the category's own featured items first, as big cards; then the rest */}
                    <FeaturedGrid products={c.products.filter((p) => p.featured)} onOpen={openView} canOrder={asGuest} />
                    <Grid>
                      {c.products.filter((p) => !p.featured).map((p, i) => (
                        <ProductCard
                          key={p.id}
                          product={p}
                          index={i}
                          qty={cart.qtyByProduct.get(p.id) ?? 0}
                          onIncrement={canOrder ? increment : preview ? openView : null}
                          onDecrement={decrement}
                          onOpen={openView}
                        />
                      ))}
                    </Grid>
                  </section>
                ))}
              </>
            )}
            <LegalFooter className="mt-6" />
          </motion.div>
        )}
      </AnimatePresence>

      {canOrder && screen === "menu" && (
        <>
          <CartBar count={cart.count} total={cartTotal} ringTick={ringTick} onOpen={() => setCartOpen(true)} />
          {cart.count === 0 && !order && <RateLastReminder />}
          <AnimatePresence>{cart.count === 0 && order && <TrackPill key="track" big={remote} number={(drive && order.driveNumber) || order.number} label={t(order.rounds.some((r) => r.status === "pending") ? (remote ? "driveRound_pending" : "round_pending") : "round_accepted")} onOpen={goTrack} />}</AnimatePresence>
        </>
      )}

      {canOrder && (
        <GuestNamePopup
          open={nameOpen}
          name={guestName}
          onSave={(v) => {
            guest.save(v);
            setNameOpen(false);
          }}
          onSkip={() => {
            guest.skip();
            setNameOpen(false);
          }}
        />
      )}

      <ProductView product={openProduct} onClose={() => setOpenProduct(null)} onAdd={canOrder ? addFromView : null} />

      {canOrder && (
        <CartSheet
          open={cartOpen}
          onClose={() => setCartOpen(false)}
          cart={cart}
          products={products}
          taxRate={taxRate}
          openOrderNumber={(drive && order?.driveNumber) || (order?.number ?? null)}
          goesTo={[drive ? t("driveGoesTo", { branch: branchName }) : pickup ? t("pickupGoesTo", { branch: branchName }) : t("goesTo", { branch: branchName, label: tableLabel }), guestName ? t("forName", { name: guestName }) : null].filter(Boolean).join(" · ")}
          car={drive ? { value: car, onChange: setCar } : null}
          sending={sending}
          badLineIds={badLineIds}
          onSend={send}
          animations={animations}
        />
      )}
    </div>
  );
}

function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-2.5 min-[700px]:grid-cols-3 min-[1000px]:grid-cols-4 min-[1300px]:grid-cols-5 min-[1600px]:grid-cols-6">{children}</div>;
}

/** The branch isn't taking drive-thru orders now. Live: it opens by itself. */
function DriveClosed({ branchName, branchSlug, animations, pickup = false }: { branchName: string; branchSlug: string; animations: AnimationFiles; pickup?: boolean }) {
  const t = useT(menuDict);
  return (
    <div className="mx-auto flex min-h-dvh max-w-[560px] flex-col" data-drive-closed>
      <MenuHeader>
        <DrivePill pickup={pickup} />
      </MenuHeader>
      <motion.main initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 260, damping: 28 }} className="flex flex-1 flex-col items-center justify-center px-6 pb-16 text-center">
        <StatusAnimation step="empty" files={animations} size={168} />
        <p className="mt-6 text-[13px] font-bold text-season-ink">{t("atBranch", { branch: branchName })}</p>
        <h1 className="mt-2 text-[26px] leading-tight font-bold text-balance">{t(pickup ? "pickupClosedTitle" : "driveClosedTitle")}</h1>
        <p className="mt-3 max-w-[38ch] text-[15px] leading-relaxed text-ink-2">{t(pickup ? "pickupClosedBody" : "driveClosedBody")}</p>
        <a href={`/menu?branch=${encodeURIComponent(branchSlug)}`} className="mt-8 inline-flex h-12 items-center rounded-full border border-line-3 px-6 text-[15px] font-semibold text-ink hover:border-line-hover">
          {t("busyBrowse")}
        </a>
      </motion.main>
    </div>
  );
}

/** Shown to a phone scanning a table that another phone already ordered from. */
function TableBusy({ label, branchName, branchSlug, animations }: { label: string; branchName: string; branchSlug: string; animations: AnimationFiles }) {
  const t = useT(menuDict);
  return (
    <div className="mx-auto flex min-h-dvh max-w-[560px] flex-col">
      <MenuHeader>
        <TablePill label={label} />
      </MenuHeader>
      <motion.main
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 260, damping: 28 }}
        className="flex flex-1 flex-col items-center justify-center px-6 pb-16 text-center"
      >
        <StatusAnimation step="callWaiter" files={animations} size={168} />
        <p className="mt-6 text-[13px] font-bold text-season-ink">
          {t("atBranch", { branch: branchName })} · {t("tableLabel", { label })}
        </p>
        <h1 className="mt-2 text-[26px] leading-tight font-bold text-balance">{t("busyTitle")}</h1>
        <p className="mt-3 max-w-[38ch] text-[15px] leading-relaxed text-ink-2">{t("busyBody")}</p>
        <a
          href={`/menu?branch=${encodeURIComponent(branchSlug)}`}
          className="mt-8 inline-flex h-12 items-center rounded-full border border-line-3 px-6 text-[15px] font-semibold text-ink hover:border-line-hover"
        >
          {t("busyBrowse")}
        </a>
      </motion.main>
    </div>
  );
}
