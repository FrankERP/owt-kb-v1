// The keyboard on a computer (2026-12-26, «Cada app en su lugar»): which key asks for what, decided here
// once, apart from the page that answers (`KeyboardShortcuts.tsx`).
//
// Never while typing, never over a control that has its own use for the key, and never in Atril, whose pages
// turn with Space and the arrows. The arrows of the calendar's list are the list's own (`AgendaView`).

/** A computer: a tablet's pedal also sends keys, and those belong to Atril. */
export const COMPUTER = "(pointer: fine)";

export type Shortcut = "search" | "play" | "keyUp" | "keyDown" | "help";

/** A Mac or an iPad, whose command key is ⌘; anything else has Ctrl. */
export const hasCommandKey = (platform: string): boolean => /^(Mac|iP)/.test(platform);

/** What the «?» sheet lists, in its order. Every key here acts on a song, a mix or Alabanza's calendar, so
 *  someone outside Alabanza is offered no sheet at all (`KeyboardShortcuts`, `NavMenu`). */
export const shortcutList = (command: boolean): ReadonlyArray<{ keys: readonly string[]; does: string }> => [
  { keys: ["/", command ? "⌘ K" : "Ctrl K"], does: "Buscar una canción" },
  { keys: ["Espacio"], does: "Reproducir o pausar la mezcla" },
  { keys: ["+", "−"], does: "Subir o bajar el tono de la canción" },
  { keys: ["↑", "↓"], does: "Moverte por los servicios del calendario" },
  { keys: ["Enter", "Esc"], does: "Abrir el servicio y volver a la lista" },
  { keys: ["?"], does: "Ver estos atajos" },
];

export interface KeyPress {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat: boolean;
}

export interface ShortcutScene {
  /** The focus is where text goes (a field, a select, an editable block). */
  typing: boolean;
  /** The focus is on something a key presses (a button, a link, a slider…). */
  pressable: boolean;
  /** Atril is open. */
  stage: boolean;
  /** A dialog is open. */
  dialog: boolean;
  /** …and it shows a song's chart, so it is a song as much as its page is. */
  dialogHasKey: boolean;
  /** A mix is loaded in the player. */
  mix: boolean;
}

export function shortcutFor(e: KeyPress, s: ShortcutScene): Shortcut | null {
  if (s.stage || s.typing || e.repeat) return null;
  // With Shift it is the browser's own (Firefox's console), as every other ⌘/Ctrl key is.
  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) return e.key.toLowerCase() === "k" && !s.dialog ? "search" : null;
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  // Alone, Shift is not looked at: on a Spanish keyboard «/» and «?» need it.
  switch (e.key) {
    case "/":
      return s.dialog ? null : "search";
    case "?":
      return s.dialog ? null : "help";
    case " ":
      return s.mix && !s.pressable && (!s.dialog || s.dialogHasKey) ? "play" : null;
    case "+":
    case "=": // the same key, with no Shift, on an English keyboard
      return !s.dialog || s.dialogHasKey ? "keyUp" : null;
    case "-":
    case "−":
      return !s.dialog || s.dialogHasKey ? "keyDown" : null;
    default:
      return null;
  }
}

const TYPING = 'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="range"]), textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"], [role="combobox"]';
const PRESSABLE =
  'a[href], button, summary, input, audio, video, [role="button"], [role="link"], [role="menuitem"], [role="option"], [role="radio"], [role="switch"], [role="checkbox"], [role="slider"], [role="tab"], [tabindex]:not([tabindex="-1"])';

export const isTypingTarget = (el: Element | null): boolean => !!el?.closest(TYPING);
export const isPressableTarget = (el: Element | null): boolean => !!el?.closest(PRESSABLE);

/** Where «/» and ⌘K land: the library's search field, by this id on that page or by this hash from any other. */
export const LIBRARY_SEARCH_ID = "buscar";
/** The avatar menu's «Atajos de teclado» asks for the sheet with this event. */
export const SHORTCUTS_EVENT = "owt:shortcuts";
