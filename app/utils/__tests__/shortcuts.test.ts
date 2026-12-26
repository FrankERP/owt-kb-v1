/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { hasCommandKey, isPressableTarget, isTypingTarget, shortcutFor, shortcutList, type KeyPress, type ShortcutScene } from "../shortcuts";

const press = (key: string, extra: Partial<KeyPress> = {}): KeyPress => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, ...extra });
const page: ShortcutScene = { typing: false, pressable: false, stage: false, dialog: false, dialogHasKey: false, mix: true };
const ALL = [press("/"), press("k", { metaKey: true }), press(" "), press("+"), press("-"), press("?")];

describe("shortcutFor", () => {
  it("answers each key on a page", () => {
    expect(ALL.map((e) => shortcutFor(e, page))).toEqual(["search", "search", "play", "keyUp", "keyDown", "help"]);
    expect(shortcutFor(press("K", { ctrlKey: true }), page)).toBe("search");
  });
  it("answers nothing while typing nor in Atril", () => {
    expect(ALL.map((e) => shortcutFor(e, { ...page, typing: true }))).toEqual(ALL.map(() => null));
    expect(ALL.map((e) => shortcutFor(e, { ...page, stage: true }))).toEqual(ALL.map(() => null));
  });
  it("leaves the browser's own: zoom, find, a held key", () => {
    expect([press("+", { metaKey: true }), press("-", { ctrlKey: true }), press("/", { ctrlKey: true }), press("+", { repeat: true }), press("K", { ctrlKey: true, shiftKey: true }), press("k", { metaKey: true, shiftKey: true })].map((e) => shortcutFor(e, page))).toEqual(Array(6).fill(null));
    expect(shortcutFor(press("?", { shiftKey: true }), page)).toBe("help");
  });
  it("Space needs a mix, and leaves a focused control its own press", () => {
    expect(shortcutFor(press(" "), { ...page, mix: false })).toBeNull();
    expect(shortcutFor(press(" "), { ...page, pressable: true })).toBeNull();
    // The key still moves with the focus on a button: + and − are nobody else's.
    expect(shortcutFor(press("+"), { ...page, pressable: true })).toBe("keyUp");
  });
  it("over a dialog only a song's own keys answer, and only when the dialog is a song", () => {
    const confirm = { ...page, dialog: true };
    expect(ALL.map((e) => shortcutFor(e, confirm))).toEqual(ALL.map(() => null));
    expect(ALL.map((e) => shortcutFor(e, { ...confirm, dialogHasKey: true }))).toEqual([null, null, "play", "keyUp", "keyDown", null]);
  });
});

describe("shortcutList", () => {
  it("names the one key this computer has", () => {
    expect(shortcutList(hasCommandKey("MacIntel"))[0].keys).toEqual(["/", "⌘ K"]);
    expect(shortcutList(hasCommandKey("Win32"))[0].keys).toEqual(["/", "Ctrl K"]);
  });
});

describe("what has the focus", () => {
  const at = (html: string) => {
    document.body.innerHTML = html;
    return document.body.querySelector("[data-at]");
  };
  it("a field, a select and an editable block are typing; a slider and a box are not", () => {
    for (const html of ["<input data-at>", '<input type="search" data-at>', "<textarea data-at></textarea>", "<select data-at></select>", '<div contenteditable="true"><b data-at></b></div>']) expect(isTypingTarget(at(html))).toBe(true);
    for (const html of ['<input type="range" data-at>', '<input type="checkbox" data-at>', "<p data-at></p>"]) expect(isTypingTarget(at(html))).toBe(false);
  });
  it("a button, a link and a slider are pressable, their insides too; the page is not", () => {
    for (const html of ["<button><i data-at></i></button>", '<a href="/x" data-at></a>', '<div role="slider" tabindex="0" data-at></div>', "<summary data-at></summary>"]) expect(isPressableTarget(at(html))).toBe(true);
    expect(isPressableTarget(at('<main tabindex="-1" data-at></main>'))).toBe(false);
    expect(isPressableTarget(document.body)).toBe(false);
  });
});
