"use client";

import { useEffect, useRef, useState } from "react";

export type StreamEvent = { type: string; id?: number; at?: string; [key: string]: unknown };
export type StreamStatus = "connecting" | "open" | "reconnecting";

const EVENT_TYPES = [
  "order.created",
  "order.updated",
  "order.paid",
  "call.created",
  "call.done",
  "table.updated",
  "drive.updated",
  "feedback.created",
  "feedback.updated",
  "shift.opened",
  "shift.closed",
  "menu.updated",
  "stock.changed",
  "stock.order",
  "stock.purchase",
  "stock.availability",
  "stock.alert",
  "stock.temp",
  "stock.transfer",
  "stock.count",
  "stock.request",
  "attendance.punch",
  "hr.request",
];

/**
 * Subscribes to /api/stream. `onEvent` fires for every bus event; `onReconnect` fires after the
 * connection drops and comes back (refetch there, because events are not replayed).
 *
 *   useEventStream("/api/stream?app=pos", { onEvent: () => refetch(), onReconnect: refetch });
 *   useEventStream(`/api/stream?table=${token}`, { onEvent: (e) => ... });
 *
 * Pass null as url to disconnect.
 */
export function useEventStream(
  url: string | null,
  handlers: { onEvent?: (event: StreamEvent) => void; onReconnect?: () => void },
): StreamStatus {
  const [status, setStatus] = useState<StreamStatus>("connecting");
  const ref = useRef(handlers);
  useEffect(() => {
    ref.current = handlers;
  });

  useEffect(() => {
    if (!url) return;
    return listen(url, {
      status: setStatus,
      event: (e) => ref.current.onEvent?.(e),
      again: () => ref.current.onReconnect?.(),
    });
  }, [url]);

  return status;
}

type Listener = { status: (s: StreamStatus) => void; event: (e: StreamEvent) => void; again: () => void };
type Line = { listeners: Set<Listener>; status: StreamStatus; close: () => void };
const lines = new Map<string, Line>();

/** One connection per address, shared by every part of the page that listens to it. */
function listen(url: string, l: Listener): () => void {
  const line = lines.get(url) ?? connect(url);
  line.listeners.add(l);
  l.status(line.status);
  return () => {
    line.listeners.delete(l);
    // A moment's grace: the next screen usually wants the same line.
    setTimeout(() => {
      if (line.listeners.size || lines.get(url) !== line) return;
      lines.delete(url);
      line.close();
    }, 1000);
  };
}

function connect(url: string): Line {
  let source: EventSource | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let wasOpen = false;
  let closed = false;
  const line: Line = {
    listeners: new Set(),
    status: "connecting",
    close: () => {
      closed = true;
      clearTimeout(retry);
      source?.close();
    },
  };
  lines.set(url, line);
  const setStatus = (s: StreamStatus) => {
    line.status = s;
    for (const l of [...line.listeners]) l.status(s);
  };
  const open = () => {
    source = new EventSource(url);
    source.addEventListener("ready", () => {
      setStatus("open");
      if (wasOpen) for (const l of [...line.listeners]) l.again();
      wasOpen = true;
      attempt = 0;
    });
    const onMessage = (msg: MessageEvent) => {
      let event: StreamEvent;
      try {
        event = JSON.parse(msg.data) as StreamEvent;
      } catch {
        return; // malformed
      }
      for (const l of [...line.listeners]) {
        try {
          l.event(event);
        } catch (err) {
          console.error(err); // one listener never silences the others
        }
      }
    };
    for (const type of EVENT_TYPES) source.addEventListener(type, onMessage);
    source.onerror = () => {
      source?.close();
      if (closed) return;
      setStatus("reconnecting");
      // Exponential backoff up to 15s; also covers 401 (EventSource can't read the status).
      retry = setTimeout(open, Math.min(15_000, 1000 * 2 ** attempt++));
    };
  };
  open();
  return line;
}
