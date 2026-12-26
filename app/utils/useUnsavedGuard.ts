"use client";

// One place that knows "someone on this page has work that is not saved yet" (Fable review,
// 2026-12-23, finding 5). Before this, each editor guarded only its own exits: the month grid
// asked on Escape and «Cancelar» but not when the admin clicked another tab of the panel, the
// setlist editor and the song form closed on a backdrop tap, and «Mi disponibilidad» covered a
// page refresh but not a tap on the bottom nav. Each screen had a different idea of what counts
// as leaving.
//
// WHY a module-level registry and not props: the screens that hold the work (MonthGenerator,
// SetlistEditor, KidsPlanner…) sit two or three components below the things that make you
// leave (the admin rail, the sheet that hosts the editor, the navbar). Threading a `dirty`
// prop up through every layer is how one layer gets missed. An editor says `useUnsavedGuard
// (dirty)`; whoever is about to throw the work away asks `confirmLeaveIfUnsaved()`.
//
// WHY `window.confirm` and not the branded CueDialog: an in-app link click must be cancelled
// synchronously, inside the click handler, before Next's router sees it. A dialog that answers
// later has to cancel first and then open the page itself. `ProposalEditor` does exactly that with its
// own dialog (`pageLinkOf`); the editors here share one question about work that several may hold.

import { useEffect, useId } from "react";

export const UNSAVED_LEAVE_COPY = "Tienes cambios sin guardar. ¿Salir sin guardarlos?";

const holders = new Set<string>();

/** True while any mounted editor holds unsaved work. */
export function hasUnsavedWork(): boolean {
  return holders.size > 0;
}

/**
 * Asks before throwing away unsaved work. Returns true when it is fine to go on: nothing is
 * unsaved, or the person said yes. Call it from a tab change, a sheet dismissal, a month change.
 *
 * `own`: when the caller closes ONE editor and knows whether that editor is dirty, it passes it, so
 * closing a clean «Nueva canción» form never asks because the setlist behind it has unsaved songs.
 * Without it the question is about the whole page (a tab change, a nav link).
 */
export function confirmLeaveIfUnsaved(own?: boolean, message: string = UNSAVED_LEAVE_COPY): boolean {
  if (own === false) return true;
  if (own === undefined && !hasUnsavedWork()) return true;
  if (typeof window === "undefined") return true;
  return window.confirm(message);
}

function onBeforeUnload(e: BeforeUnloadEvent) {
  if (!hasUnsavedWork()) return;
  e.preventDefault();
  e.returnValue = "";
}

/** Where a click leads, when it is a plain left click on a same-origin link to another page; else null. */
export function pageLinkOf(e: MouseEvent): string | null {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const target = e.target instanceof Element ? e.target : null;
  const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
  if (!anchor) return null;
  if (anchor.target && anchor.target !== "_self") return null;
  if (anchor.hasAttribute("download")) return null;
  let url: URL;
  try {
    url = new URL(anchor.href, window.location.href);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin) return null;
  // Same page, only the hash changes: nothing is lost.
  if (url.pathname === window.location.pathname && url.search === window.location.search) return null;
  return url.pathname + url.search + url.hash;
}

/**
 * Runs in the CAPTURE phase on `document`, which is before React's own listeners on the root, so
 * cancelling here keeps `next/link` from navigating at all.
 */
function onDocumentClick(e: MouseEvent) {
  if (!hasUnsavedWork() || pageLinkOf(e) === null) return;
  if (window.confirm(UNSAVED_LEAVE_COPY)) return;
  e.preventDefault();
  e.stopPropagation();
}

let listening = false;
function sync() {
  if (typeof window === "undefined") return;
  if (holders.size > 0 && !listening) {
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onDocumentClick, true);
    listening = true;
  } else if (holders.size === 0 && listening) {
    window.removeEventListener("beforeunload", onBeforeUnload);
    document.removeEventListener("click", onDocumentClick, true);
    listening = false;
  }
}

/** Registers this component's unsaved work while `dirty` is true; unmounting clears it. */
export function useUnsavedGuard(dirty: boolean): void {
  const id = useId();
  useEffect(() => {
    if (!dirty) return;
    holders.add(id);
    sync();
    return () => {
      holders.delete(id);
      sync();
    };
  }, [dirty, id]);
}

/** Tests only. */
export function __resetUnsavedGuardForTests(): void {
  holders.clear();
  sync();
}
