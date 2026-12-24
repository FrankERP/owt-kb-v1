"use client";

import { useEffect, useState } from "react";
import { PRESETS, TextScaleMode, applyScale, getStoredMode, setStoredMode } from "@/app/utils/textZoom";
import SegmentedControl from "@/app/components/ui/SegmentedControl";
import { useMediaQuery } from "@/app/components/ui/useMediaQuery";
import { SHEET_TITLE } from "@/app/utils/homeHero";

function Key({ children }: { children: string }) {
  return <kbd className="rounded border border-ink/[0.18] px-1.5 py-0.5 font-label text-[13px] font-semibold text-ink">{children}</kbd>;
}

/**
 * Segmented text-size control. Persists the choice device-locally and applies it
 * immediately. «Automático» is the app's own size, the same as «Normal».
 *
 * ON A COMPUTER it says how to zoom instead (2026-12-23). The control works through
 * `text-size-adjust`, which only phones and tablets obey, so there it was five buttons that did
 * nothing. CSS `zoom` on the root was the alternative and was left out: it scales the `svh` the
 * dialogs are capped by (92svh at «Máximo» is a window and a half, «Guardar» below the screen),
 * it is invisible to the breakpoints, so the planner is squeezed instead of reflowing, and the
 * menus and popovers placed from measured rects land off their button. The browser's own zoom
 * does all three right.
 *
 * A section in the page's own type (the «millones» pass, 2026-10-26): small-caps
 * title, a 15 px hint, the house bar filled and full width, and a 17 px sample
 * line in the body face — the bordered card it used to draw (and the `bare` prop
 * that removed it for `SettingsCard`) are gone with the card they matched.
 */
export default function TextSizeControl() {
  const [mode, setMode] = useState<TextScaleMode>("auto");
  // The primary pointer: a mouse or a trackpad, not a finger.
  const computer = useMediaQuery("(pointer: fine)");

  // Initialise from storage after mount (localStorage is client-only).
  useEffect(() => { setMode(getStoredMode()); }, []);

  function choose(next: TextScaleMode) {
    setMode(next);
    setStoredMode(next);
    applyScale(next);
  }

  if (computer) {
    return (
      <section className="space-y-4">
        <h2 className={SHEET_TITLE}>Tamaño de texto</h2>
        <p className="font-body text-[15px] leading-snug text-ink-muted">
          En la compu, usa <Key>Ctrl</Key> y <Key>+</Key> para agrandar toda la página (en Mac, <Key>Cmd</Key> y <Key>+</Key>). Con{" "}
          <Key>−</Key> se achica y con <Key>0</Key> vuelve a su tamaño. En tu teléfono, aquí mismo eliges el tamaño.
        </p>
      </section>
    );
  }

  return (
    <section className="space-y-4">
      <h2 className={SHEET_TITLE}>Tamaño de texto</h2>
      <p className="font-body text-[15px] leading-snug text-ink-muted">
        «Automático» es el tamaño normal de la app. Se guarda solo en este dispositivo.
      </p>
      <SegmentedControl
        label="Tamaño de texto"
        value={mode}
        onChange={choose}
        options={PRESETS.map((p) => ({ value: p.mode, label: p.label }))}
        tone="filled"
        className="w-full [&>button]:flex-1"
      />
      <p className="font-body text-[17px] leading-snug text-ink-dim">
        Así se lee el setlist del domingo.
      </p>
    </section>
  );
}
