"use client";

import { ArrowLeft, ImagePlus, Plus, Trash2, X } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button, Chip, Input, Spinner, Textarea, useToast } from "@/components/ui";
import { adminDict } from "@/i18n/dictionaries/admin";
import { errorMessage, errorsDict } from "@/i18n/dictionaries/errors";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatAmount, formatMoney, parseAmount } from "@/lib/money";
import { spring } from "@/lib/motion";
import type { AdminProduct } from "@/server/admin-menu";
import type { BranchOption } from "./branch-select";
import { Check, IconButton, Panel, Select, Switch, useAdminApi, useConfirm } from "./ui";
import { OffersPanel } from "./offers-panel";

const TAGS = ["seasonal", "keto", "gluten_free", "sugar_free", "new"] as const;

type SizeRow = { key: string; id?: number; nameAr: string; nameEn: string; price: string; isDefault: boolean };
type OptionRow = { key: string; id?: number; nameAr: string; nameEn: string; price: string; isDefault: boolean };
type GroupRow = { key: string; id?: number; nameAr: string; nameEn: string; required: boolean; min: number; max: number; options: OptionRow[] };
type FormState = {
  categoryId: number;
  nameAr: string;
  nameEn: string;
  descAr: string;
  descEn: string;
  price: string;
  image: string | null;
  tags: string[];
  featured: boolean;
  active: boolean;
  sizes: SizeRow[];
  groups: GroupRow[];
  offBranchIds: number[];
};

let seq = 0;
const key = () => `k${++seq}`;

function toForm(p: AdminProduct | null, categoryId: number): FormState {
  if (!p) {
    return {
      categoryId,
      nameAr: "",
      nameEn: "",
      descAr: "",
      descEn: "",
      price: "",
      image: null,
      tags: [],
      featured: false,
      active: true,
      sizes: [],
      groups: [],
      offBranchIds: [],
    };
  }
  return {
    categoryId: p.categoryId,
    nameAr: p.nameAr,
    nameEn: p.nameEn,
    descAr: p.descAr ?? "",
    descEn: p.descEn ?? "",
    price: formatAmount(p.price, 3),
    image: p.image,
    tags: p.tags,
    featured: p.featured,
    active: p.active,
    sizes: p.sizes.map((s) => ({ key: key(), id: s.id, nameAr: s.nameAr, nameEn: s.nameEn, price: formatAmount(s.price, 3), isDefault: s.isDefault })),
    groups: p.optionGroups.map((g) => ({
      key: key(),
      id: g.id,
      nameAr: g.nameAr,
      nameEn: g.nameEn,
      required: g.required,
      min: g.min,
      max: g.max,
      options: g.options.map((o) => ({ key: key(), id: o.id, nameAr: o.nameAr, nameEn: o.nameEn, price: formatAmount(o.price, 3), isDefault: o.isDefault })),
    })),
    offBranchIds: p.offBranchIds,
  };
}

/** Full product editor: names, prices, photo, sizes, option groups, tags, visibility, branches. */
export function ProductEditor({
  product,
  defaultCategoryId,
  categories,
  branches,
  featuredSection,
}: {
  product: AdminProduct | null;
  defaultCategoryId: number;
  categories: { id: number; nameAr: string; nameEn: string }[];
  branches: BranchOption[];
  featuredSection: { nameAr: string; nameEn: string };
}) {
  const t = useT(adminDict);
  const te = useT(errorsDict);
  const { locale } = useLocale();
  const router = useRouter();
  const toast = useToast();
  const { call, busy } = useAdminApi();
  const { confirm, dialog: confirmDialog } = useConfirm();
  const [form, setForm] = useState<FormState>(() => toForm(product, defaultCategoryId));
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setSize = (i: number, patch: Partial<SizeRow>) => set("sizes", form.sizes.map((s, j) => (j === i ? { ...s, ...patch } : patch.isDefault ? { ...s, isDefault: false } : s)));
  const setGroup = (i: number, patch: Partial<GroupRow>) => set("groups", form.groups.map((g, j) => (j === i ? { ...g, ...patch } : g)));
  const setOption = (gi: number, oi: number, patch: Partial<OptionRow>) => {
    const g = form.groups[gi];
    const single = g.max <= 1;
    setGroup(gi, { options: g.options.map((o, j) => (j === oi ? { ...o, ...patch } : patch.isDefault && single ? { ...o, isDefault: false } : o)) });
  };

  const lowestSize = form.sizes.length ? Math.min(...form.sizes.map((s) => parseAmount(s.price) ?? Infinity)) : null;

  const upload = async (file: File) => {
    setUploading(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/admin/uploads", { method: "POST", body, headers: { "x-cafeflow-app": "admin" } });
      const data = await res.json();
      if (!res.ok) throw new ApiError(data?.error?.code ?? "http_error", res.status, data?.error?.message ?? "");
      set("image", data.path as string);
    } catch (err) {
      toast.error(errorMessage(te, err));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const save = async () => {
    if (!form.nameAr.trim() || !form.nameEn.trim()) return toast.error(t("fillNames"));
    const money = (text: string) => parseAmount(text);
    const sizes = form.sizes.map((s) => ({ id: s.id, nameAr: s.nameAr.trim(), nameEn: s.nameEn.trim(), price: money(s.price), isDefault: s.isDefault }));
    const optionGroups = form.groups.map((g) => ({
      id: g.id,
      nameAr: g.nameAr.trim(),
      nameEn: g.nameEn.trim(),
      required: g.required,
      min: g.min,
      max: g.max,
      options: g.options.map((o) => ({ id: o.id, nameAr: o.nameAr.trim(), nameEn: o.nameEn.trim(), price: money(o.price || "0"), isDefault: o.isDefault })),
    }));
    const price = sizes.length ? Math.min(...sizes.map((s) => s.price ?? 0)) : money(form.price);
    const prices = [price, ...sizes.map((s) => s.price), ...optionGroups.flatMap((g) => g.options.map((o) => o.price))];
    if (prices.some((p) => p === null || p < 0)) return toast.error(t("invalidPrice"));
    const names = [...sizes, ...optionGroups, ...optionGroups.flatMap((g) => g.options)];
    if (names.some((n) => !n.nameAr || !n.nameEn)) return toast.error(t("fillNames"));

    const body = {
      categoryId: form.categoryId,
      nameAr: form.nameAr.trim(),
      nameEn: form.nameEn.trim(),
      descAr: form.descAr.trim() || null,
      descEn: form.descEn.trim() || null,
      price,
      image: form.image,
      tags: form.tags,
      featured: form.featured,
      active: form.active,
      sizes,
      optionGroups,
      offBranchIds: form.offBranchIds,
    };
    const saved = product
      ? await call<AdminProduct>(`/api/admin/products/${product.id}`, { method: "PUT", body, success: t("saved") })
      : await call<AdminProduct>("/api/admin/products", { body, success: t("saved"), refresh: false });
    if (!saved) return;
    if (!product) router.replace(`/admin/menu/products/${saved.id}`);
    else setForm(toForm(saved, saved.categoryId)); // new rows now have ids
  };

  return (
    <>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Link href="/admin/menu" className="inline-flex h-11 items-center gap-2 rounded-control pe-3 text-sm font-semibold text-ink-2 hover:text-ink">
          <ArrowLeft className="size-4 rtl:-scale-x-100" aria-hidden />
          {t("backToMenu")}
        </Link>
      </div>
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm text-ink-3">{product ? t("editProduct") : t("newProduct")}</p>
          <h1 className="truncate text-[26px] leading-tight font-bold md:text-[30px]">{pick(form, "name", locale) || t("newProduct")}</h1>
        </div>
      </header>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        className="grid gap-4 pb-28 lg:grid-cols-[minmax(0,1fr)_340px]"
      >
        <div className="flex min-w-0 flex-col gap-4">
          <Panel title={t("basics")}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label={t("nameAr")} value={form.nameAr} onChange={(e) => set("nameAr", e.target.value)} dir="rtl" required maxLength={120} />
              <Input label={t("nameEn")} value={form.nameEn} onChange={(e) => set("nameEn", e.target.value)} dir="ltr" required maxLength={120} />
              <Textarea label={t("descAr")} value={form.descAr} onChange={(e) => set("descAr", e.target.value)} dir="rtl" rows={3} maxLength={1000} />
              <Textarea label={t("descEn")} value={form.descEn} onChange={(e) => set("descEn", e.target.value)} dir="ltr" rows={3} maxLength={1000} />
              <Select label={t("category")} value={form.categoryId} onChange={(e) => set("categoryId", Number(e.target.value))}>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {pick(c, "name", locale)}
                  </option>
                ))}
              </Select>
              {form.sizes.length ? (
                <div className="flex flex-col justify-end gap-1.5">
                  <span className="text-sm font-semibold text-ink-2">{t("price")}</span>
                  <p className="flex h-[46px] items-center rounded-control border border-dashed border-line px-3.5 text-[13px] leading-tight text-ink-2">
                    {t("priceFromSizes", { price: lowestSize !== null && Number.isFinite(lowestSize) ? formatMoney(lowestSize, locale) : "—" })}
                  </p>
                </div>
              ) : (
                <Input
                  label={t("price")}
                  hint={t("priceHint")}
                  value={form.price}
                  onChange={(e) => set("price", e.target.value)}
                  inputMode="decimal"
                  dir="ltr"
                  required
                  placeholder="3.500"
                  name="price"
                />
              )}
            </div>
          </Panel>

          <Panel
            title={t("sizes")}
            hint={t("sizesHint")}
            actions={
              <Button
                size="sm"
                variant="secondary"
                start={<Plus className="size-4" aria-hidden />}
                onClick={() => set("sizes", [...form.sizes, { key: key(), nameAr: "", nameEn: "", price: form.sizes.at(-1)?.price ?? form.price, isDefault: form.sizes.length === 0 }])}
              >
                {t("addSize")}
              </Button>
            }
            bodyClassName={form.sizes.length ? undefined : "hidden"}
          >
            <ul className="flex flex-col gap-2">
              <AnimatePresence initial={false}>
                {form.sizes.map((s, i) => (
                  <motion.li
                    key={s.key}
                    layout
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, x: 20 }}
                    transition={spring.press}
                    className="grid grid-cols-2 items-end gap-2 rounded-control border border-line bg-field p-2.5 sm:grid-cols-[1fr_1fr_120px_auto_auto]"
                  >
                    <Input label={t("nameAr")} value={s.nameAr} onChange={(e) => setSize(i, { nameAr: e.target.value })} dir="rtl" placeholder={t("sizeName", { n: i + 1 })} />
                    <Input label={t("nameEn")} value={s.nameEn} onChange={(e) => setSize(i, { nameEn: e.target.value })} dir="ltr" />
                    <Input label={t("price")} value={s.price} onChange={(e) => setSize(i, { price: e.target.value })} inputMode="decimal" dir="ltr" />
                    <label className="flex h-[46px] items-center gap-2 px-1 text-sm">
                      <input type="radio" name="default-size" checked={s.isDefault} onChange={() => setSize(i, { isDefault: true })} className="size-5 accent-[#0e7a43]" />
                      {t("defaultChoice")}
                    </label>
                    <IconButton label={t("removeItem", { name: s.nameAr || t("sizeName", { n: i + 1 }) })} tone="danger" onClick={() => set("sizes", form.sizes.filter((_, j) => j !== i))}>
                      <Trash2 className="size-4" aria-hidden />
                    </IconButton>
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
          </Panel>

          <Panel
            title={t("optionGroups")}
            hint={t("optionGroupsHint")}
            actions={
              <Button
                size="sm"
                variant="secondary"
                start={<Plus className="size-4" aria-hidden />}
                onClick={() =>
                  set("groups", [
                    ...form.groups,
                    { key: key(), nameAr: "", nameEn: "", required: false, min: 0, max: 1, options: [{ key: key(), nameAr: "", nameEn: "", price: "0", isDefault: false }] },
                  ])
                }
              >
                {t("addGroup")}
              </Button>
            }
            bodyClassName={form.groups.length ? undefined : "hidden"}
          >
            <div className="flex flex-col gap-3">
              <AnimatePresence initial={false}>
                {form.groups.map((g, gi) => (
                  <motion.div
                    key={g.key}
                    layout
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, x: 20 }}
                    transition={spring.press}
                    className="rounded-card border border-line-2 bg-field p-3"
                  >
                    <div className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
                      <Input label={t("nameAr")} value={g.nameAr} onChange={(e) => setGroup(gi, { nameAr: e.target.value })} dir="rtl" placeholder={t("groupN", { n: gi + 1 })} />
                      <Input label={t("nameEn")} value={g.nameEn} onChange={(e) => setGroup(gi, { nameEn: e.target.value })} dir="ltr" />
                      <IconButton label={t("removeItem", { name: g.nameAr || t("groupN", { n: gi + 1 }) })} tone="danger" onClick={() => set("groups", form.groups.filter((_, j) => j !== gi))}>
                        <Trash2 className="size-4" aria-hidden />
                      </IconButton>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
                      <label className="flex items-center gap-1 text-sm text-ink-2">
                        <Switch
                          size="sm"
                          checked={g.required}
                          label={t("requiredGroup")}
                          onChange={(v) => setGroup(gi, { required: v, min: v ? Math.max(1, g.min) : 0 })}
                        />
                        {t("requiredGroup")}
                      </label>
                      <NumberField label={t("minChoices")} value={g.min} min={g.required ? 1 : 0} max={g.max} onChange={(v) => setGroup(gi, { min: v })} />
                      <NumberField label={t("maxChoices")} value={g.max} min={Math.max(1, g.min)} max={Math.max(1, g.options.length)} onChange={(v) => setGroup(gi, { max: v })} />
                      <span className="text-xs text-ink-3">{g.max <= 1 ? t("singleChoice") : t("multiChoice")}</span>
                    </div>
                    <ul className="mt-3 flex flex-col gap-1.5">
                      {g.options.map((o, oi) => (
                        <li key={o.key} className="grid grid-cols-[1fr_1fr] items-center gap-2 sm:grid-cols-[1fr_1fr_110px_auto_auto]">
                          <input
                            aria-label={`${t("nameAr")} ${oi + 1}`}
                            value={o.nameAr}
                            onChange={(e) => setOption(gi, oi, { nameAr: e.target.value })}
                            dir="rtl"
                            className="h-11 min-w-0 rounded-control border border-line bg-bg px-3 text-[15px] focus:border-line-strong focus:outline-none"
                          />
                          <input
                            aria-label={`${t("nameEn")} ${oi + 1}`}
                            value={o.nameEn}
                            onChange={(e) => setOption(gi, oi, { nameEn: e.target.value })}
                            dir="ltr"
                            className="h-11 min-w-0 rounded-control border border-line bg-bg px-3 text-[15px] focus:border-line-strong focus:outline-none"
                          />
                          <input
                            aria-label={`${t("optionPrice")} ${oi + 1}`}
                            value={o.price}
                            onChange={(e) => setOption(gi, oi, { price: e.target.value })}
                            inputMode="decimal"
                            dir="ltr"
                            placeholder="+0.000"
                            className="h-11 min-w-0 rounded-control border border-line bg-bg px-3 text-[15px] tabular focus:border-line-strong focus:outline-none"
                          />
                          <label className="flex h-11 items-center gap-2 px-1 text-sm text-ink-2">
                            <input type="checkbox" checked={o.isDefault} onChange={(e) => setOption(gi, oi, { isDefault: e.target.checked })} className="size-5 accent-[#0e7a43]" />
                            {t("defaultChoice")}
                          </label>
                          <IconButton
                            label={t("removeItem", { name: o.nameAr || String(oi + 1) })}
                            tone="danger"
                            disabled={g.options.length <= 1}
                            onClick={() => {
                              const options = g.options.filter((_, j) => j !== oi);
                              setGroup(gi, { options, max: Math.min(g.max, Math.max(1, options.length)), min: Math.min(g.min, options.length) });
                            }}
                          >
                            <X className="size-4" aria-hidden />
                          </IconButton>
                        </li>
                      ))}
                    </ul>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="mt-2"
                      start={<Plus className="size-4" aria-hidden />}
                      onClick={() => setGroup(gi, { options: [...g.options, { key: key(), nameAr: "", nameEn: "", price: "0", isDefault: false }] })}
                    >
                      {t("addOption")}
                    </Button>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          </Panel>
        </div>

        <div className="flex flex-col gap-4">
          <Panel title={t("photo")} hint={t("photoHint")}>
            <div className="relative flex aspect-square items-center justify-center overflow-hidden rounded-card bg-white">
              <AnimatePresence mode="wait">
                {form.image ? (
                  <motion.img
                    key={form.image}
                    src={form.image}
                    alt=""
                    initial={{ opacity: 0, scale: 0.92 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0 }}
                    transition={spring.sheet}
                    className="size-full object-contain"
                  />
                ) : (
                  <ImagePlus className="size-10 text-neutral-300" aria-hidden />
                )}
              </AnimatePresence>
              {uploading && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/50">
                  <Spinner className="size-7 text-ink" label={t("uploading")} />
                </div>
              )}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              aria-label={t("uploadPhoto")}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void upload(file);
              }}
            />
            <div className="mt-3 flex gap-2">
              <Button variant="secondary" className="flex-1" loading={uploading} onClick={() => fileRef.current?.click()} start={<ImagePlus className="size-4" aria-hidden />}>
                {form.image ? t("changePhoto") : t("uploadPhoto")}
              </Button>
              {form.image && (
                <IconButton label={t("removePhoto")} tone="danger" onClick={() => set("image", null)}>
                  <Trash2 className="size-4" aria-hidden />
                </IconButton>
              )}
            </div>
          </Panel>

          <Panel title={t("visibility")}>
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-[15px] font-semibold">{t("active")}</p>
                  <p className="text-xs text-ink-3">{t("activeHint")}</p>
                </div>
                <Switch checked={form.active} onChange={(v) => set("active", v)} label={t("active")} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-[15px] font-semibold">{t("featured")}</p>
                  <p className="text-xs text-ink-3">{t("featuredHint", { section: pick(featuredSection, "name", locale) })}</p>
                </div>
                <Switch checked={form.featured} onChange={(v) => set("featured", v)} label={t("featured")} />
              </div>
            </div>
          </Panel>

          {product && <OffersPanel productId={product.id} basePrice={product.price} branches={branches} />}

          <Panel title={t("tags")}>
            <div className="flex flex-wrap gap-2">
              {TAGS.map((tag) => {
                const on = form.tags.includes(tag);
                return (
                  <Chip key={tag} active={on} onClick={() => set("tags", on ? form.tags.filter((x) => x !== tag) : [...form.tags, tag])} className="text-sm">
                    {t(`tag_${tag}`)}
                  </Chip>
                );
              })}
            </div>
          </Panel>

          <Panel title={t("availability")} hint={t("availabilityHint")}>
            <div className="flex flex-col">
              {branches.map((b) => (
                <Check
                  key={b.id}
                  checked={!form.offBranchIds.includes(b.id)}
                  onChange={(on) => set("offBranchIds", on ? form.offBranchIds.filter((x) => x !== b.id) : [...form.offBranchIds, b.id])}
                  label={pick(b, "name", locale)}
                />
              ))}
            </div>
          </Panel>

          {product && (
            <Button
              variant="ghost"
              className="text-danger-ink hover:bg-danger-soft hover:text-danger-ink"
              start={<Trash2 className="size-4" aria-hidden />}
              onClick={async () => {
                if (!(await confirm({ title: t("deleteProduct"), body: t("confirmDeleteProduct", { name: pick(product, "name", locale) }), danger: true }))) return;
                const ok = await call(`/api/admin/products/${product.id}`, { method: "DELETE", success: t("deleted"), refresh: false });
                if (ok) {
                  router.replace("/admin/menu");
                  router.refresh();
                }
              }}
            >
              {t("deleteProduct")}
            </Button>
          )}
        </div>

        {/* sticky save bar */}
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-bg/90 backdrop-blur md:start-64 print:hidden">
          <div className="mx-auto flex max-w-[1600px] items-center justify-end gap-3 px-4 py-3 md:px-8">
            <Link href="/admin/menu" className="inline-flex h-12 items-center rounded-control px-4 text-[15px] font-semibold text-ink-2 hover:bg-control hover:text-ink">
              {t("backToMenu")}
            </Link>
            <Button type="submit" size="md" loading={busy} className={cn("min-w-40 rounded-full")}>
              {t("saveProduct")}
            </Button>
          </div>
        </div>
      </form>
      {confirmDialog}
    </>
  );
}

function NumberField({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm text-ink-2">
      {label}
      <input
        type="number"
        lang="en"
        dir="ltr"
        value={value}
        min={min}
        max={max}
        onChange={(e) => {
          const n = Math.round(Number(e.target.value));
          if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)));
        }}
        className="h-11 w-16 rounded-control border border-line bg-bg px-2 text-center text-[15px] tabular focus:border-line-strong focus:outline-none"
      />
    </label>
  );
}
