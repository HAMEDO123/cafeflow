"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { newLineId, sameSelection, type CartLine, type Selection } from "./model";

/**
 * Cart state for one table. Kept in sessionStorage so a refresh (or the phone killing the tab)
 * doesn't lose it; it's only a per-device convenience and always renders fine without storage.
 */
export function useCart(storageKey: string | null) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [note, setNote] = useState("");
  const loaded = useRef(false);

  useEffect(() => {
    if (!storageKey) return;
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (raw) {
        const data = JSON.parse(raw) as { lines?: CartLine[]; note?: string };
        if (Array.isArray(data.lines)) setLines(data.lines.filter((l) => l && typeof l.productId === "number" && l.qty > 0));
        if (typeof data.note === "string") setNote(data.note);
      }
    } catch {
      /* storage unavailable */
    }
    loaded.current = true;
  }, [storageKey]);

  useEffect(() => {
    if (!storageKey || !loaded.current) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({ lines, note }));
    } catch {
      /* storage unavailable */
    }
  }, [storageKey, lines, note]);

  /** Adds qty of a configured product; merges into an identical line (same size, options and note). */
  const add = useCallback((productId: number, selection: Selection, qty = 1, lineNote = "") => {
    setLines((list) => {
      const i = list.findIndex((l) => l.productId === productId && l.note === lineNote && sameSelection(l, selection));
      if (i >= 0) return list.map((l, j) => (j === i ? { ...l, qty: Math.min(99, l.qty + qty) } : l));
      return [...list, { id: newLineId(), productId, sizeId: selection.sizeId, optionIds: [...selection.optionIds], qty, note: lineNote }];
    });
  }, []);

  const setQty = useCallback((id: string, qty: number) => {
    setLines((list) => (qty <= 0 ? list.filter((l) => l.id !== id) : list.map((l) => (l.id === id ? { ...l, qty: Math.min(99, qty) } : l))));
  }, []);

  const setLineNote = useCallback((id: string, value: string) => {
    setLines((list) => list.map((l) => (l.id === id ? { ...l, note: value.slice(0, 200) } : l)));
  }, []);

  /** Removes one unit from the most recently added line of a product (the card's − button). */
  const decrementProduct = useCallback((productId: number) => {
    setLines((list) => {
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].productId !== productId) continue;
        const line = list[i];
        return line.qty <= 1 ? list.filter((_, j) => j !== i) : list.map((l, j) => (j === i ? { ...l, qty: l.qty - 1 } : l));
      }
      return list;
    });
  }, []);

  const clear = useCallback(() => {
    setLines([]);
    setNote("");
  }, []);

  const qtyByProduct = useMemo(() => {
    const map = new Map<number, number>();
    for (const l of lines) map.set(l.productId, (map.get(l.productId) ?? 0) + l.qty);
    return map;
  }, [lines]);

  const count = useMemo(() => lines.reduce((n, l) => n + l.qty, 0), [lines]);

  return { lines, note, setNote, add, setQty, setLineNote, decrementProduct, clear, qtyByProduct, count };
}

export type CartApi = ReturnType<typeof useCart>;
