"use client";

// Where the assistant's button is and whether its panel is open, shared by the two places that
// draw the button: the top bar (phones and tablets, `AssistantTopButton`) and the floating bubble
// (`AssistantBubble`: wide screens, and any page without a top bar). On a phone the bubble sat on
// the content, over the keys of the setlist, so while a top bar is mounted the bubble gives way.

import { useSyncExternalStore } from "react";
import { useSession } from "next-auth/react";
import { usePathname } from "next/navigation";
import { canUseAdminChat } from "@/app/utils/adminChat";

type Dock = { open: boolean; topBars: number };

const CLOSED: Dock = { open: false, topBars: 0 };
let dock: Dock = CLOSED;
let opener: HTMLElement | null = null;
const listeners = new Set<() => void>();

function set(next: Partial<Dock>) {
  dock = { ...dock, ...next };
  listeners.forEach((l) => l());
}

export function useAssistantDock(): Dock {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => dock,
    () => CLOSED,
  );
}

/** Opens or closes the panel, and remembers which button did, to give it the focus back. */
export function toggleAssistant(from: HTMLElement | null) {
  opener = from;
  set({ open: !dock.open });
}

export function closeAssistant() {
  if (dock.open) set({ open: false });
}

export function assistantOpener(): HTMLElement | null {
  return opener?.isConnected ? opener : null;
}

/** A top bar with the button is on the page until the returned function runs. */
export function holdTopBar(): () => void {
  set({ topBars: dock.topBars + 1 });
  return () => set({ topBars: dock.topBars - 1 });
}

const HIDDEN_ROUTES = /^\/(auth|studio|oauth)(\/|$)/;

/** COSMETIC, as ADR-0060 says: `/api/admin/chat` checks the live access record on every request. */
export function useAssistantEligible(): boolean {
  const { data: session } = useSession();
  const pathname = usePathname() ?? "/";
  const user = session?.user;
  return (
    !!user &&
    !user.isImpersonating &&
    !HIDDEN_ROUTES.test(pathname) &&
    canUseAdminChat({ role: user.role, ministries: user.ministries ?? ["worship"] })
  );
}
