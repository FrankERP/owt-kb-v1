"use client";
// The keyboard on a computer, mounted once in the layout. It does nothing of its own: it presses what is
// already on the page (the library's search field, the chart's own − and +, the player's play), so a key and
// a click can never do two different things. Which key means what: `shortcuts.ts`.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { usePlayer } from "@/app/context/PlayerContext";
import { useStage } from "@/app/context/StageContext";
import { COMPUTER, hasCommandKey, isPressableTarget, isTypingTarget, LIBRARY_SEARCH_ID, shortcutFor, shortcutList, SHORTCUTS_EVENT } from "@/app/utils/shortcuts";
import { availableSections, navAccess } from "./navSections";
import CueDialog from "./ui/CueDialog";
import Keycap from "./ui/Keycap";
import { useMediaQuery } from "./ui/useMediaQuery";

/** The dialog on top, if any: layers are appended in the order they open. */
const topDialog = () => Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).filter((d) => !d.closest("[inert]")).pop() ?? null;

/** The chart's own half-step button, wherever a song is open; one inside a folded or covered part does not count. */
const keyStep = (scope: ParentNode, by: 1 | -1) =>
  Array.from(scope.querySelectorAll<HTMLButtonElement>(`[data-key-step="${by}"]`)).find((b) => !b.disabled && !b.closest('[inert], [aria-hidden="true"]')) ?? null;

export default function KeyboardShortcuts() {
  const computer = useMediaQuery(COMPUTER);
  const { player, togglePlay } = usePlayer();
  const { stage } = useStage();
  const { data: session } = useSession();
  const [help, setHelp] = useState(false);
  const searchLink = useRef<HTMLAnchorElement>(null);
  const mix = !!player.track;
  const inStage = !!stage;
  const worship = !!session?.user && availableSections(navAccess(session.user)).includes("worship");

  useEffect(() => {
    if (!computer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const target = e.target instanceof Element ? e.target : null;
      const dialog = topDialog();
      const asked = shortcutFor(e, {
        typing: isTypingTarget(target),
        pressable: isPressableTarget(target),
        stage: inStage,
        dialog: !!dialog,
        dialogHasKey: !!dialog && !!keyStep(dialog, 1),
        mix,
      });
      if (!asked) return;
      if (asked === "keyUp" || asked === "keyDown") {
        const button = keyStep(dialog ?? document, asked === "keyUp" ? 1 : -1);
        if (!button) return;
        e.preventDefault();
        button.click();
        return;
      }
      if (asked === "search") {
        if (!worship) return;
        e.preventDefault();
        const field = document.getElementById(LIBRARY_SEARCH_ID) as HTMLInputElement | null;
        if (field) {
          field.focus();
          field.select();
        } else {
          // A real link's click, so a page with unsaved work asks before it is left, as with any other.
          searchLink.current?.click();
        }
        return;
      }
      if (asked === "help" && !worship) return;
      e.preventDefault();
      if (asked === "play") togglePlay();
      else setHelp(true);
    };
    const onAsk = () => setHelp(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(SHORTCUTS_EVENT, onAsk);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(SHORTCUTS_EVENT, onAsk);
    };
  }, [computer, inStage, mix, togglePlay, worship]);

  // The sheet only opens in a browser, so the server's «no» never paints.
  const command = typeof navigator !== "undefined" && hasCommandKey(navigator.platform);

  return (
    <>
      <Link ref={searchLink} href={`/biblioteca#${LIBRARY_SEARCH_ID}`} prefetch={false} hidden tabIndex={-1} aria-hidden="true" />
      <CueDialog open={help} title="Atajos de teclado" label="Atajos de teclado" size="sm" onDismiss={() => setHelp(false)}>
        <dl className="divide-y divide-ink/[0.10] px-5 pb-5">
          {shortcutList(command).map(({ keys, does }) => (
            <div key={does} className="flex items-center justify-between gap-4 py-3">
              <dt className="min-w-0 font-body text-[15px] text-ink">{does}</dt>
              <dd className="flex shrink-0 flex-wrap justify-end gap-1.5">
                {keys.map((k) => (
                  <Keycap key={k}>{k}</Keycap>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </CueDialog>
    </>
  );
}
