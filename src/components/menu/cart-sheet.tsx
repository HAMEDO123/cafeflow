"use client";

import { AnimatePresence, motion, useAnimate } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { CarFront } from "@/components/ui/icons";
import { Money } from "@/components/ui/money";
import { menuDict } from "@/i18n/dictionaries/menu";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { extractTax, formatMoney } from "@/lib/money";
import { spring } from "@/lib/motion";
import type { CartApi } from "./use-cart";
import { selectionSummary, unitPrice, type CartLine, type ProductIndex } from "./model";
import { ProductImage } from "./product-image";
import { StatusAnimation, type AnimationFiles } from "./status-animation";
import { useBackClose, useScrollLock } from "./use-back-close";

type Props = {
  open: boolean;
  onClose: () => void;
  cart: CartApi;
  products: ProductIndex;
  taxRate: number;
  /** Open order number when "add more" joins an existing order. */
  openOrderNumber: number | null;
  /** "Your order goes to <branch> · table <n>" */
  goesTo: string;
  /** Drive-thru: what the car looks like, so the window finds it. */
  car?: { value: string; onChange: (v: string) => void } | null;
  sending: boolean;
  /** Line ids the server refused (unavailable products). */
  badLineIds: string[];
  onSend: () => void;
  animations: AnimationFiles;
};

/** Full-screen cart: lines with photo, options, stepper and note; total with tax; big green send. */
export function CartSheet({ open, onClose, cart, products, taxRate, openOrderNumber, goesTo, car, sending, badLineIds, onSend, animations }: Props) {
  useBackClose(open, onClose, "cart");
  useScrollLock(open);
  const t = useT(menuDict);
  const { locale } = useLocale();

  const total = cart.lines.reduce((sum, l) => {
    const p = products.get(l.productId);
    return p ? sum + unitPrice(p, l) * l.qty : sum;
  }, 0);
  const hasMissing = cart.lines.some((l) => !products.get(l.productId) || badLineIds.includes(l.id));
  // A new drive-thru order needs the car; more on the same order doesn't.
  const carNeeded = !!car && openOrderNumber === null;
  const [carNag, setCarNag] = useState(0);
  const send = () => {
    if (carNeeded && !car.value.trim()) return setCarNag((n) => n + 1);
    onSend();
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="cart"
          role="dialog"
          aria-modal="true"
          aria-label={t("yourOrder")}
          className="fixed inset-0 z-[55] flex flex-col bg-sheet"
          initial={{ y: "100%" }}
          animate={{ y: 0 }}
          exit={{ y: "100%" }}
          transition={spring.sheet}
        >
          <header className="flex items-center gap-3 border-b border-line px-4 pt-[max(14px,env(safe-area-inset-top))] pb-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-[20px] font-bold">{t("yourOrder")}</h2>
              {openOrderNumber !== null && <p className="text-[13px] text-ink-2">{t("sendToSame", { number: openOrderNumber })}</p>}
            </div>
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              onClick={onClose}
              aria-label={t("closeCart")}
              className="grid size-11 place-items-center rounded-full bg-control text-ink"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </motion.button>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
            {cart.lines.length === 0 ? (
              <div className="flex flex-col items-center gap-3 pt-14 text-center">
                <StatusAnimation step="empty" files={animations} size={150} />
                <p className="mt-2 text-[18px] font-bold">{t("cartEmpty")}</p>
                <p className="text-[14px] text-ink-2">{t("cartEmptyHint")}</p>
                <button type="button" onClick={onClose} className="mt-3 h-12 rounded-full bg-action px-6 text-[15px] font-bold text-white">
                  {t("browseMenu")}
                </button>
              </div>
            ) : (
              <ul className="mx-auto flex max-w-[640px] flex-col gap-2.5">
                <AnimatePresence initial={false}>
                  {cart.lines.map((line) => (
                    <CartRow key={line.id} line={line} cart={cart} products={products} bad={badLineIds.includes(line.id)} locale={locale} />
                  ))}
                </AnimatePresence>
                {carNeeded && <CarField value={car.value} onChange={car.onChange} nag={carNag} />}
                <li className="mt-2">
                  <label htmlFor="cart-note" className="mb-1.5 block text-[13px] font-semibold text-ink-2">
                    {t("orderNote")}
                  </label>
                  <textarea
                    id="cart-note"
                    rows={2}
                    maxLength={300}
                    value={cart.note}
                    onChange={(e) => cart.setNote(e.target.value)}
                    placeholder={t(car ? "driveNotePlaceholder" : "orderNotePlaceholder")}
                    className="w-full resize-none rounded-[12px] border border-hair bg-input px-3.5 py-2.5 text-[16px] text-ink placeholder:text-ink-3 focus:border-line-strong focus:outline-none"
                  />
                </li>
              </ul>
            )}
          </div>

          {cart.lines.length > 0 && (
            <footer className="border-t border-line bg-sheet px-4 pt-3 pb-[max(14px,env(safe-area-inset-bottom))]">
              <div className="mx-auto max-w-[640px]">
                <div className="mb-3 flex items-end justify-between gap-3">
                  <div>
                    <p className="text-[13px] text-ink-2">{t("total")}</p>
                    <p className="text-[12px] text-ink-3">
                      {t("taxIncluded", { rate: taxRate, amount: formatMoney(extractTax(total, taxRate), locale) })}
                    </p>
                  </div>
                  <motion.div key={total} initial={{ scale: 1.08 }} animate={{ scale: 1 }} transition={spring.pop}>
                    <Money fils={total} className="text-[22px] font-bold" />
                  </motion.div>
                </div>
                {hasMissing && (
                  <p role="alert" className="mb-2 text-[13px] text-season-ink">
                    {t("lineUnavailable")}
                  </p>
                )}
                <p className="mb-2 text-center text-[13px] font-semibold text-ink-2">{goesTo}</p>
                <motion.button
                  type="button"
                  onClick={send}
                  disabled={sending || hasMissing}
                  whileTap={{ scale: 0.97 }}
                  transition={spring.press}
                  className="flex h-14 w-full items-center justify-between rounded-full bg-action px-5 text-[16px] font-bold text-white shadow-[0_10px_30px_rgba(14,122,67,.35)] disabled:opacity-60"
                >
                  <span className="flex items-center gap-2.5">
                    {sending && <span className="inline-block size-4 animate-spin rounded-full border-2 border-white border-t-transparent" aria-hidden />}
                    {sending ? t("sending") : openOrderNumber !== null ? t("sendMore") : t("sendOrder")}
                  </span>
                  <span className="tabular text-[14px] font-semibold opacity-90">{t("cartCount", { count: cart.count })}</span>
                </motion.button>
              </div>
            </footer>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

const CAR_COLORS = [
  { ar: "أبيض", en: "White", hex: "#f4f4f2" },
  { ar: "أسود", en: "Black", hex: "#16161a" },
  { ar: "فضي", en: "Silver", hex: "#b9bec6" },
  { ar: "رمادي", en: "Grey", hex: "#6b7079" },
  { ar: "أحمر", en: "Red", hex: "#c8322f" },
  { ar: "أزرق", en: "Blue", hex: "#2f5fc8" },
  { ar: "كحلي", en: "Navy", hex: "#1f2a4d" },
  { ar: "بيج", en: "Beige", hex: "#d8c7a3" },
];
const ALL_COLOR_WORDS = CAR_COLORS.flatMap((c) => [c.ar, c.en]);

/** The colour is the first word; tapping a colour swaps it and keeps the rest. */
function splitCar(value: string) {
  const v = value.trimStart();
  const first = v.split(/\s+/)[0] ?? "";
  const hit = ALL_COLOR_WORDS.find((w) => w.toLowerCase() === first.toLowerCase());
  return hit ? { color: hit, rest: v.slice(first.length).trimStart() } : { color: null, rest: v };
}

/** Drive-thru: colour chips plus make or plate, so the window knows which car is theirs. */
function CarField({ value, onChange, nag }: { value: string; onChange: (v: string) => void; nag: number }) {
  const t = useT(menuDict);
  const { locale } = useLocale();
  const [scope, animate] = useAnimate<HTMLLIElement>();
  const input = useRef<HTMLInputElement>(null);
  const { color, rest } = splitCar(value);
  const missing = nag > 0 && !value.trim();
  useEffect(() => {
    if (!nag || !scope.current) return;
    scope.current.scrollIntoView({ behavior: "smooth", block: "center" });
    input.current?.focus({ preventScroll: true });
    void animate(scope.current, { x: [0, -8, 8, -5, 5, 0] }, { duration: 0.4 });
  }, [nag, scope, animate]);
  const setColor = (c: (typeof CAR_COLORS)[number]) => {
    const word = c[locale];
    onChange(color === c.ar || color === c.en ? rest : `${word} ${rest}`.trimEnd() + (rest ? "" : " "));
  };
  return (
    <li ref={scope} className={cn("mt-2 rounded-card border p-3", missing ? "border-danger/70 bg-danger/5" : "border-info/30 bg-info/5")} data-car-field>
      <label htmlFor="cart-car" className="flex items-center gap-1.5 text-[14px] font-bold">
        <CarFront className="size-[18px] text-info-ink" aria-hidden />
        {t("driveCar")}
      </label>
      <p className={cn("mt-0.5 text-[12.5px]", missing ? "font-semibold text-danger-ink" : "text-ink-3")}>{missing ? t("driveCarMissing") : t("driveCarHint")}</p>
      <div className="mt-2.5 flex flex-wrap gap-1.5" role="group" aria-label={t("driveCarColor")}>
        {CAR_COLORS.map((c) => {
          const on = color === c.ar || color === c.en;
          return (
            <button
              key={c.en}
              type="button"
              aria-pressed={on}
              onClick={() => setColor(c)}
              className={cn("flex h-9 items-center gap-1.5 rounded-full border px-2.5 text-[13px] font-semibold transition-colors", on ? "border-ink bg-ink text-bg" : "border-hair bg-input text-ink-2")}
            >
              <span className="size-4 rounded-full border border-black/20" style={{ background: c.hex }} aria-hidden />
              {c[locale]}
            </button>
          );
        })}
      </div>
      <input
        ref={input}
        id="cart-car"
        maxLength={40}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t("driveCarPlaceholder")}
        aria-invalid={missing || undefined}
        className={cn("mt-2.5 h-12 w-full rounded-[12px] border bg-input px-3.5 text-[16px] text-ink placeholder:text-ink-3 focus:outline-none", missing ? "border-danger" : "border-hair focus:border-line-strong")}
      />
    </li>
  );
}

function CartRow({ line, cart, products, bad, locale }: { line: CartLine; cart: CartApi; products: ProductIndex; bad: boolean; locale: "ar" | "en" }) {
  const t = useT(menuDict);
  const product = products.get(line.productId);
  const [noteOpen, setNoteOpen] = useState(!!line.note);
  const missing = !product || bad;
  const name = product ? pick(product, "name", locale) : "—";
  const summary = product ? selectionSummary(product, line, locale) : "";
  const price = product ? unitPrice(product, line) : 0;

  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: locale === "ar" ? 60 : -60, transition: { duration: 0.2 } }}
      transition={spring.press}
      className={cn("rounded-card border bg-surface p-2.5", missing ? "border-danger/60" : "border-line")}
    >
      <div className="flex gap-3">
        <ProductImage src={product?.image} className="size-16 shrink-0 rounded-[12px]" />
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-start justify-between gap-2">
            <p className="text-[14px] leading-snug font-bold">{name}</p>
            <Money fils={price * line.qty} className="pt-px text-[14px] font-bold text-price-warm" />
          </div>
          {summary && <p className="mt-0.5 text-[12px] leading-snug text-ink-3">{summary}</p>}
          {missing && <p className="mt-0.5 text-[12px] text-season-ink">{t("unavailable")}</p>}
          <div className="mt-auto flex items-center justify-between gap-2 pt-1.5">
            <button
              type="button"
              onClick={() => setNoteOpen((v) => !v)}
              className="-ms-1 min-h-11 px-1 text-[12px] font-semibold text-ink-2 underline decoration-line-strong underline-offset-4"
            >
              {line.note && !noteOpen ? line.note : t("addNote")}
            </button>
            <div className="flex items-center gap-1 rounded-full border border-line bg-field p-[3px] ltr:flex-row-reverse" role="group" aria-label={name}>
              <motion.button
                type="button"
                whileTap={{ scale: 0.85 }}
                onClick={() => cart.setQty(line.id, line.qty + 1)}
                disabled={missing}
                aria-label={t("increase")}
                className="grid size-11 place-items-center rounded-full bg-control disabled:opacity-40"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </motion.button>
              <motion.span key={line.qty} initial={{ scale: 1.35 }} animate={{ scale: 1 }} transition={spring.pop} className="tabular min-w-5 text-center text-[14px] font-bold">
                {line.qty}
              </motion.span>
              <motion.button
                type="button"
                whileTap={{ scale: 0.85 }}
                onClick={() => cart.setQty(line.id, line.qty - 1)}
                aria-label={line.qty <= 1 ? t("remove") : t("decrease")}
                className="grid size-11 place-items-center rounded-full bg-control"
              >
                {line.qty <= 1 ? (
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
                  </svg>
                ) : (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
                    <path d="M5 12h14" />
                  </svg>
                )}
              </motion.button>
            </div>
          </div>
        </div>
      </div>
      <AnimatePresence initial={false}>
        {noteOpen && (
          <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6, transition: { duration: 0.12 } }} className="pt-2">
            <input
              aria-label={t("note")}
              value={line.note}
              maxLength={200}
              autoFocus={!line.note}
              onChange={(e) => cart.setLineNote(line.id, e.target.value)}
              onBlur={() => !line.note && setNoteOpen(false)}
              placeholder={t("notePlaceholder")}
              className="h-11 w-full rounded-[10px] border border-hair bg-input px-3 text-[16px] text-ink placeholder:text-ink-3 focus:border-line-strong focus:outline-none"
            />
          </motion.div>
        )}
      </AnimatePresence>
    </motion.li>
  );
}
