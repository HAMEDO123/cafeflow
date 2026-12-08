"use client";

import { ChevronDown, ChevronUp, ImageOff, Pencil, Plus, Search, Star, Trash2 } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Badge, Button, Dialog, Input, Money } from "@/components/ui";
import { adminDict } from "@/i18n/dictionaries/admin";
import { commonDict } from "@/i18n/dictionaries/common";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { Check, IconButton, PageHeader, Switch, useAdminApi, useConfirm } from "./ui";

export type EditorProduct = {
  id: number;
  nameAr: string;
  nameEn: string;
  price: number;
  image: string | null;
  tags: string[];
  featured: boolean;
  active: boolean;
  sizes: number;
  offCount: number;
};
export type EditorCategory = { id: number; nameAr: string; nameEn: string; active: boolean; products: EditorProduct[] };

const TAG_KEYS = { seasonal: "tag_seasonal", keto: "tag_keto", gluten_free: "tag_gluten_free", sugar_free: "tag_sugar_free", new: "tag_new" } as const;

function move<T>(list: T[], index: number, delta: number): T[] {
  const next = [...list];
  const target = index + delta;
  if (target < 0 || target >= next.length) return list;
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/** Categories on the start side, the selected category's items on the other; search spans all items. */
export function MenuEditor({ categories: initial }: { categories: EditorCategory[] }) {
  const t = useT(adminDict);
  const tc = useT(commonDict);
  const { locale } = useLocale();
  const { call } = useAdminApi();
  const { confirm, dialog: confirmDialog } = useConfirm();

  // Local copy for optimistic reorders/toggles; re-synced whenever the server sends fresh props.
  const [cats, setCats] = useState(initial);
  useEffect(() => setCats(initial), [initial]);
  const [selectedId, setSelectedId] = useState<number | null>(initial[0]?.id ?? null);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<EditorCategory | "new" | null>(null);

  const selected = cats.find((c) => c.id === selectedId) ?? cats[0];
  const total = cats.reduce((n, c) => n + c.products.length, 0);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    return cats.flatMap((c) => c.products.filter((p) => p.nameAr.toLowerCase().includes(q) || p.nameEn.toLowerCase().includes(q)));
  }, [cats, query]);

  const patchProductLocal = (id: number, patch: Partial<EditorProduct>) =>
    setCats((list) => list.map((c) => ({ ...c, products: c.products.map((p) => (p.id === id ? { ...p, ...patch } : p)) })));

  const moveCategory = (index: number, delta: number) => {
    const next = move(cats, index, delta);
    if (next === cats) return;
    setCats(next);
    void call("/api/admin/categories/reorder", { method: "PUT", body: { ids: next.map((c) => c.id) } });
  };

  const moveProduct = (index: number, delta: number) => {
    if (!selected) return;
    const products = move(selected.products, index, delta);
    if (products === selected.products) return;
    setCats((list) => list.map((c) => (c.id === selected.id ? { ...c, products } : c)));
    void call(`/api/admin/categories/${selected.id}/products/reorder`, { method: "PUT", body: { ids: products.map((p) => p.id) } });
  };

  const toggleProduct = (p: EditorProduct, field: "active" | "featured") => {
    patchProductLocal(p.id, { [field]: !p[field] });
    void call(`/api/admin/products/${p.id}`, { method: "PATCH", body: { [field]: !p[field] } });
  };

  return (
    <>
      <PageHeader
        title={t("menuTitle")}
        subtitle={t("menuSubtitle", { categories: cats.length, products: total })}
        actions={
          <Button start={<Plus className="size-4" aria-hidden />} variant="secondary" onClick={() => setEditing("new")}>
            {t("addCategory")}
          </Button>
        }
      />

      <div className="relative mb-4">
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("searchProducts")}
          aria-label={t("searchProducts")}
          start={<Search className="size-4" aria-hidden />}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
        {/* categories */}
        <section aria-label={t("categories")} className={cn("flex flex-col self-start overflow-hidden rounded-tile border border-line bg-surface p-2 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)]", results && "hidden lg:flex")} data-cat-list>
          <h2 className="px-3 pt-2 pb-2 text-xs font-bold tracking-wide text-ink-3 uppercase">{t("categories")}</h2>
          <ul className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto max-lg:max-h-64">
            {cats.map((c, i) => {
              const isSel = c.id === selected?.id;
              return (
                <motion.li layout transition={spring.press} key={c.id} className="flex items-center">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedId(c.id);
                      setQuery("");
                    }}
                    aria-current={isSel ? "true" : undefined}
                    className={cn(
                      "flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-control px-3 py-2 text-start text-[15px] transition-colors",
                      isSel ? "bg-control font-semibold text-ink" : "text-ink-2 hover:bg-control/60 hover:text-ink",
                    )}
                  >
                    <span className={cn("size-1.5 shrink-0 rounded-full", isSel ? "bg-season" : "bg-transparent")} />
                    <span className={cn("min-w-0 flex-1 truncate", !c.active && "line-through opacity-60")}>{pick(c, "name", locale)}</span>
                    <span className="shrink-0 text-xs text-ink-3 tabular">{c.products.length}</span>
                  </button>
                  {isSel && (
                    <span className="flex shrink-0">
                      <IconButton label={t("moveUp")} onClick={() => moveCategory(i, -1)} disabled={i === 0} className="size-9">
                        <ChevronUp className="size-4" aria-hidden />
                      </IconButton>
                      <IconButton label={t("moveDown")} onClick={() => moveCategory(i, 1)} disabled={i === cats.length - 1} className="size-9">
                        <ChevronDown className="size-4" aria-hidden />
                      </IconButton>
                    </span>
                  )}
                </motion.li>
              );
            })}
          </ul>
        </section>

        {/* products */}
        <section className="min-w-0 rounded-tile border border-line bg-surface">
          {results ? (
            <div className="flex min-h-16 items-center border-b border-line px-4 md:px-5">
              <h2 className="text-base font-bold">{t("searchResults", { count: results.length })}</h2>
            </div>
          ) : (
            selected && (
              <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3 md:px-5">
                <div className="me-auto min-w-0">
                  <h2 className="truncate text-lg font-bold">{pick(selected, "name", locale)}</h2>
                  <p className="text-xs text-ink-3">
                    {pick(selected, "name", locale === "ar" ? "en" : "ar")} · {t("productsCount", { count: selected.products.length })}
                  </p>
                </div>
                <Switch
                  checked={selected.active}
                  label={`${t("active")}: ${pick(selected, "name", locale)}`}
                  onChange={(v) => {
                    setCats((list) => list.map((c) => (c.id === selected.id ? { ...c, active: v } : c)));
                    void call(`/api/admin/categories/${selected.id}`, { method: "PATCH", body: { active: v } });
                  }}
                />
                <IconButton label={t("editCategory")} onClick={() => setEditing(selected)}>
                  <Pencil className="size-4" aria-hidden />
                </IconButton>
                <IconButton
                  label={t("deleteCategory")}
                  tone="danger"
                  disabled={selected.products.length > 0}
                  onClick={async () => {
                    if (!(await confirm({ title: t("confirmDeleteCategory", { name: pick(selected, "name", locale) }), danger: true }))) return;
                    const ok = await call(`/api/admin/categories/${selected.id}`, { method: "DELETE", success: t("deleted") });
                    if (ok) setSelectedId(null);
                  }}
                >
                  <Trash2 className="size-4" aria-hidden />
                </IconButton>
                <Link
                  href={`/admin/menu/products/new?category=${selected.id}`}
                  className="inline-flex h-11 items-center gap-2 rounded-control bg-action px-4 text-[15px] font-semibold text-white hover:bg-action-hover"
                >
                  <Plus className="size-4" aria-hidden />
                  {t("addProduct")}
                </Link>
              </div>
            )
          )}

          <ul className="divide-y divide-line">
            <AnimatePresence initial={false}>
              {(results ?? selected?.products ?? []).map((p, i, list) => (
                <motion.li
                  layout
                  key={p.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={spring.press}
                  className="flex items-center gap-3 px-3 py-2.5 md:px-4"
                >
                  <Link href={`/admin/menu/products/${p.id}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-control" aria-label={t("editItem", { name: pick(p, "name", locale) })}>
                    <span className={cn("flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-white", !p.active && "opacity-40")}>
                      {p.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={p.image} alt="" loading="lazy" className="size-full object-contain" />
                      ) : (
                        <ImageOff className="size-5 text-neutral-400" aria-hidden />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={cn("block truncate text-[15px] font-semibold", !p.active && "text-ink-3")}>{pick(p, "name", locale)}</span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
                        <Money fils={p.price} from={p.sizes > 0} className="text-price" />
                        {p.sizes > 0 && <span>· {t("sizesCount", { count: p.sizes })}</span>}
                        {p.tags.map((tag) => (
                          <Badge key={tag} tone="tag">
                            {tag in TAG_KEYS ? t(TAG_KEYS[tag as keyof typeof TAG_KEYS]) : tag}
                          </Badge>
                        ))}
                        {!p.active && <Badge tone="neutral">{t("inactive")}</Badge>}
                        {p.offCount > 0 && <Badge tone="warning">{t("offAt", { count: p.offCount })}</Badge>}
                      </span>
                    </span>
                  </Link>
                  <IconButton label={t("toggleFeatured", { name: pick(p, "name", locale) })} tone={p.featured ? "active" : "default"} onClick={() => toggleProduct(p, "featured")}>
                    <Star className="size-[18px]" fill={p.featured ? "currentColor" : "none"} aria-hidden />
                  </IconButton>
                  <Switch size="sm" checked={p.active} label={t("toggleActive", { name: pick(p, "name", locale) })} onChange={() => toggleProduct(p, "active")} />
                  {!results && (
                    <span className="hidden shrink-0 sm:flex">
                      <IconButton label={t("moveUp")} onClick={() => moveProduct(i, -1)} disabled={i === 0} className="size-9">
                        <ChevronUp className="size-4" aria-hidden />
                      </IconButton>
                      <IconButton label={t("moveDown")} onClick={() => moveProduct(i, 1)} disabled={i === list.length - 1} className="size-9">
                        <ChevronDown className="size-4" aria-hidden />
                      </IconButton>
                    </span>
                  )}
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
          {(results ?? selected?.products ?? []).length === 0 && <p className="px-4 py-12 text-center text-ink-3">{t("noProducts")}</p>}
        </section>
      </div>

      <CategoryDialog
        key={editing === "new" ? "new" : (editing?.id ?? "none")}
        category={editing}
        onClose={() => setEditing(null)}
        onSaved={(id) => {
          setEditing(null);
          if (id) setSelectedId(id);
        }}
        cancelLabel={tc("cancel")}
        saveLabel={tc("save")}
      />
      {confirmDialog}
    </>
  );
}

function CategoryDialog({
  category,
  onClose,
  onSaved,
  cancelLabel,
  saveLabel,
}: {
  category: EditorCategory | "new" | null;
  onClose: () => void;
  onSaved: (id?: number) => void;
  cancelLabel: string;
  saveLabel: string;
}) {
  const t = useT(adminDict);
  const { call, busy } = useAdminApi();
  const existing = category && category !== "new" ? category : null;
  const [nameAr, setNameAr] = useState(existing?.nameAr ?? "");
  const [nameEn, setNameEn] = useState(existing?.nameEn ?? "");
  const [active, setActive] = useState(existing?.active ?? true);

  const submit = async () => {
    if (!nameAr.trim() || !nameEn.trim()) return;
    const body = { nameAr: nameAr.trim(), nameEn: nameEn.trim(), active };
    const out = existing
      ? await call<{ id: number }>(`/api/admin/categories/${existing.id}`, { method: "PATCH", body, success: t("saved") })
      : await call<{ id: number }>("/api/admin/categories", { body, success: t("saved") });
    if (out) onSaved(out.id);
  };

  return (
    <Dialog
      open={category !== null}
      onClose={onClose}
      title={existing ? t("editCategory") : t("addCategory")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} className="flex-1">
            {cancelLabel}
          </Button>
          <Button onClick={submit} loading={busy} disabled={!nameAr.trim() || !nameEn.trim()} className="flex-1">
            {saveLabel}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Input label={t("nameAr")} value={nameAr} onChange={(e) => setNameAr(e.target.value)} dir="rtl" required maxLength={120} />
        <Input label={t("nameEn")} value={nameEn} onChange={(e) => setNameEn(e.target.value)} dir="ltr" required maxLength={120} />
        <Check checked={active} onChange={setActive} label={t("active")} />
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
