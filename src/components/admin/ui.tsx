"use client";

import { motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useCallback, useId, useState, type ReactNode, type SelectHTMLAttributes } from "react";
import { usePortal } from "@/components/portal/portal-context";
import { Button, Dialog, useToast } from "@/components/ui";
import { errorMessage, errorsDict } from "@/i18n/dictionaries/errors";
import { commonDict } from "@/i18n/dictionaries/common";
import { useT } from "@/i18n/client";
import { api, type ApiOptions } from "@/lib/api";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";

/** Page title row used by every admin page. */
export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-[26px] leading-tight font-bold tracking-tight md:text-[30px]">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-ink-2">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** Bordered panel with an optional title row. */
export function Panel({
  title,
  hint,
  actions,
  className,
  bodyClassName,
  children,
}: {
  title?: ReactNode;
  hint?: ReactNode;
  actions?: ReactNode;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn("rounded-tile border border-line bg-surface", className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 md:px-5">
          <div className="min-w-0">
            {title && <h2 className="text-base font-bold">{title}</h2>}
            {hint && <p className="mt-0.5 text-xs text-ink-3">{hint}</p>}
          </div>
          {actions}
        </div>
      )}
      <div className={cn("p-4 md:p-5", bodyClassName)}>{children}</div>
    </section>
  );
}

/** Animated on/off switch (a real button with role="switch"). */
export function Switch({
  checked,
  onChange,
  label,
  disabled,
  size = "md",
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
  size?: "sm" | "md";
}) {
  const w = size === "md" ? 48 : 40;
  const knob = size === "md" ? 22 : 18;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="group inline-flex min-h-11 shrink-0 items-center disabled:opacity-50"
    >
      <span
        className={cn("relative flex items-center rounded-full p-[3px] transition-colors", checked ? "bg-action" : "bg-line-strong")}
        style={{ width: w, height: knob + 6 }}
      >
        <motion.span
          layout
          transition={spring.thumb}
          className="block rounded-full bg-white shadow"
          style={{ width: knob, height: knob, marginInlineStart: checked ? w - knob - 6 : 0 }}
        />
      </span>
    </button>
  );
}

/** Native select styled like Input. */
export function Select({
  label,
  className,
  children,
  id,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & { label?: ReactNode; className?: string }) {
  const auto = useId();
  const fieldId = id ?? auto;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {label && (
        <label htmlFor={fieldId} className="text-sm font-semibold text-ink-2">
          {label}
        </label>
      )}
      <select
        id={fieldId}
        className="h-[46px] w-full rounded-control border border-line bg-field px-3 text-base text-ink focus:border-line-strong focus:outline-none disabled:opacity-50"
        {...rest}
      >
        {children}
      </select>
    </div>
  );
}

/** Checkbox row with a 44px target. */
export function Check({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; hint?: ReactNode }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-control px-1 hover:bg-control/60">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-5 shrink-0 accent-[#0e7a43]" />
      <span className="min-w-0">
        <span className="block text-[15px]">{label}</span>
        {hint && <span className="block text-xs text-ink-3">{hint}</span>}
      </span>
    </label>
  );
}

/** Confirm dialog driven by a promise: `const ok = await confirm({ title })`. */
export function useConfirm() {
  const t = useT(commonDict);
  const [state, setState] = useState<{ title: ReactNode; body?: ReactNode; danger?: boolean; resolve: (v: boolean) => void } | null>(null);
  const confirm = useCallback(
    (opts: { title: ReactNode; body?: ReactNode; danger?: boolean }) => new Promise<boolean>((resolve) => setState({ ...opts, resolve })),
    [],
  );
  const close = (v: boolean) => {
    state?.resolve(v);
    setState(null);
  };
  const dialog = (
    <Dialog
      open={!!state}
      onClose={() => close(false)}
      hideClose
      className="w-[min(400px,calc(100%-32px))] text-center"
      bodyClassName="px-6 pt-7 pb-5"
      footer={
        <>
          <Button variant="secondary" onClick={() => close(false)} className="flex-1">
            {t("cancel")}
          </Button>
          <Button variant={state?.danger ? "danger" : "primary"} onClick={() => close(true)} className="flex-1">
            {t("confirm")}
          </Button>
        </>
      }
    >
      {state && <ConfirmMark danger={!!state.danger} />}
      <h2 className="mt-4 text-lg font-bold text-balance">{state?.title}</h2>
      <p className="mt-1.5 text-[15px] text-ink-2">{state?.body}</p>
    </Dialog>
  );
  return { confirm, dialog };
}

/** The face of a confirm pop-up: a ring that draws itself, a mark that lands in it, and a pulse behind. */
function ConfirmMark({ danger }: { danger: boolean }) {
  const line = (delay: number) => ({ initial: { pathLength: 0 }, animate: { pathLength: 1 }, transition: { duration: 0.45, delay, ease: "easeOut" as const } });
  return (
    <span className={cn("relative mx-auto grid size-[76px] place-items-center", danger ? "text-danger" : "text-season")} aria-hidden>
      <motion.span className="absolute inset-0 rounded-full bg-current" initial={{ scale: 0.5, opacity: 0.35 }} animate={{ scale: 1.5, opacity: 0 }} transition={{ duration: 1.5, repeat: Infinity, ease: "easeOut" }} />
      <motion.svg width="76" height="76" viewBox="0 0 76 76" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" animate={danger ? { rotate: [0, -9, 8, -6, 4, 0] } : { scale: [0.8, 1.08, 1] }} transition={{ duration: 0.65, delay: 0.5 }}>
        <motion.circle cx="38" cy="38" r="33" {...line(0.1)} />
        {danger ? (
          <>
            <motion.path d="M38 22v20" strokeWidth="5.5" {...line(0.42)} />
            <motion.path d="M38 53v.2" strokeWidth="6" {...line(0.62)} />
          </>
        ) : (
          <>
            <motion.path d="M29.5 31a8.5 8.5 0 1 1 13 7.2c-3 1.9-4.5 3.6-4.5 6.8" strokeWidth="5" {...line(0.4)} />
            <motion.path d="M38 54v.2" strokeWidth="6" {...line(0.66)} />
          </>
        )}
      </motion.svg>
    </span>
  );
}

/**
 * Admin API calls with the admin session header, translated error toasts and router.refresh()
 * after a successful mutation (server components re-render with fresh data).
 */
export function useAdminApi() {
  const router = useRouter();
  const toast = useToast();
  const te = useT(errorsDict);
  const { portal } = usePortal();
  const [busy, setBusy] = useState(false);
  const call = useCallback(
    async <T,>(url: string, opts: ApiOptions & { refresh?: boolean; success?: string } = {}): Promise<T | null> => {
      const { refresh = true, success, ...rest } = opts;
      setBusy(true);
      try {
        const out = await api<T>(url, { app: portal, ...rest });
        if (success) toast.success(success);
        if (refresh) router.refresh();
        return out;
      } catch (err) {
        toast.error(errorMessage(te, err));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [router, toast, te, portal],
  );
  return { call, busy };
}

/** Small round icon button (44px) with a required aria-label. */
export function IconButton({
  label,
  onClick,
  children,
  disabled,
  tone = "default",
  className,
}: {
  label: string;
  onClick?: () => void;
  children: ReactNode;
  disabled?: boolean;
  tone?: "default" | "danger" | "active";
  className?: string;
}) {
  return (
    <motion.button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      whileTap={{ scale: 0.9 }}
      transition={spring.press}
      className={cn(
        "btn-live flex size-11 shrink-0 items-center justify-center rounded-full text-ink-2 hover:bg-control hover:text-ink disabled:opacity-30",
        tone === "danger" && "hover:bg-danger-soft hover:text-danger-ink",
        tone === "active" && "text-season-ink",
        className,
      )}
    >
      {children}
    </motion.button>
  );
}
