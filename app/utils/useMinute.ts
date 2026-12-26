"use client";

// The current minute, shared by every countdown on the page: one timer, which stops while the tab is
// hidden and catches up when it comes back. `null` on the server and in the first client render, so
// a label built from it can never differ from the server's HTML.

import { useSyncExternalStore } from "react";

const MINUTE = 60_000;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

function stop() {
  if (timer !== null) clearTimeout(timer);
  timer = null;
}

function arm() {
  stop();
  if (listeners.size === 0 || document.hidden) return;
  timer = setTimeout(tick, MINUTE - (Date.now() % MINUTE));
}

function tick() {
  listeners.forEach((listener) => listener());
  arm();
}

function onVisibility() {
  if (document.hidden) stop();
  else tick();
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) document.addEventListener("visibilitychange", onVisibility);
  listeners.add(listener);
  if (timer === null) arm();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    document.removeEventListener("visibilitychange", onVisibility);
    stop();
  };
}

export function useMinute(): Date | null {
  const minute = useSyncExternalStore(subscribe, () => Math.floor(Date.now() / MINUTE), () => null);
  return minute === null ? null : new Date(minute * MINUTE);
}
