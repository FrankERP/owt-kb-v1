import { chromium, devices } from "@playwright/test";
import { mkdirSync, existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
const out = "shots-out"; mkdirSync(out, { recursive: true });
const root = "http://localhost:3000";
const b = await chromium.launch();
const KIND = {
  phone: { ...devices["iPhone 13"] },
  small: { viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
  wide: { viewport: { width: 1440, height: 900 } },
};
const play = (key, date, w) => ({ key, date, with: w });
const KEYS = {
  s1: { slug: "gracia", total: 29, unkeyed: 1, known: 9, keys: [{ key: "A", count: 17, run: 0 }, { key: "Bb", count: 8, run: 3 }, { key: "G", count: 3, run: 0 }],
    mine: { plays: [play("Bb", "2026-12-13", ["Ximena"]), play("A", "2026-09-20", ["Beto", "Lore"]), play("A", "2026-06-07", ["Ximena"])], more: 0 },
    partners: [{ name: "Beto", plays: [play("A", "2026-11-08", ["Lore"]), play("A", "2026-09-20", ["Ana", "Lore"])], more: 0 }],
    apart: { mine: "Bb", name: "Beto", theirs: "A" } },
  s2: { slug: "ven", total: 13, unkeyed: 0, known: 3, keys: [{ key: "D", count: 9, run: 2 }, { key: "E", count: 4, run: 0 }],
    mine: { plays: [], more: 0 }, partners: [{ name: "Beto", plays: [play("D", "2026-11-29", ["Lore"])], more: 0 }], apart: null },
  s3: { slug: "fuego", total: 0, unkeyed: 0, known: 0, keys: [], mine: { plays: [], more: 0 }, partners: [], apart: null },
  s4: { slug: "refugio", total: 41, unkeyed: 0, known: 14, keys: [{ key: "C", count: 20, run: 0 }, { key: "Bb", count: 11, run: 0 }, { key: "B", count: 6, run: 0 }, { key: "Db", count: 3, run: 2 }, { key: "D", count: 1, run: 0 }],
    mine: { plays: [play("Db", "2026-12-20", ["Ximena", "Beto", "Lore"]), play("Db", "2026-12-06", ["Beto"]), play("Bb", "2026-10-11", ["Lore"]), play("C", "2026-08-02", ["Ximena"])], more: 5 },
    partners: [{ name: "Beto", plays: [play("Db", "2026-12-20", ["Ana", "Ximena"]), play("C", "2026-07-05", ["Lore"])], more: 1 }],
    apart: null },
};
async function open(kind, theme, path) {
  const c = await b.newContext({ ...KIND[kind], colorScheme: theme });
  const p = await c.newPage();
  p.on("pageerror", (e) => console.log("PAGEERROR", kind, path, String(e).split("\n")[0]));
  p.on("console", (m) => { if (m.type() === "error") console.log("CONSOLE", kind, m.text().slice(0, 200)); });
  await p.route("**/api/**", (r) => {
    const u = new URL(r.request().url());
    if (u.pathname.includes("/api/auth/session")) return r.fulfill({ json: { user: { name: "Ana", alias: "Ana", role: "member", sanityId: "m1" }, expires: "2099-01-01" } });
    if (u.pathname === "/api/me/song-keys") { const ids = (u.searchParams.get("ids") ?? "").split(","); console.log("SONGKEYS", ids.join(",")); return r.fulfill({ json: Object.fromEntries(ids.filter((i) => KEYS[i]).map((i) => [i, KEYS[i]])) }); }
    return r.fulfill({ json: {} });
  });
  await p.route(/_next\/image|ytimg/, (r) => r.abort());
  await p.goto(root + path); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(1500);
  return p;
}
async function width(p, label) {
  const w = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  console.log(w[0] > w[1] ? "DESBORDA" : "ancho ok", label, w);
  // Any element wider than its scroll box inside the dialog.
  const clipped = await p.evaluate(() => [...document.querySelectorAll("[role=dialog] *")].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "visible").map((e) => `${e.tagName}.${String(e.className).slice(0, 60)} ${e.scrollWidth}>${e.clientWidth} «${(e.textContent || "").slice(0, 40)}»`).slice(0, 6));
  if (clipped.length) console.log("CORTADO", label, clipped.join(" || "));
}
const shot = (p, n, full = false) => p.screenshot({ path: `${out}/${n}.jpg`, type: "jpeg", quality: 72, fullPage: full });
async function step(n, f) { try { await f(); } catch (e) { console.log("STEP FAILED", n, String(e).split("\n").slice(0, 3).join(" | ")); } }
async function sheetBottom(p) { await p.evaluate(() => { const d = document.querySelector("[role=dialog] .overflow-y-auto"); if (d) d.scrollTop = d.scrollHeight; }); await p.waitForTimeout(400); }
for (const [kind, theme] of [["phone", "dark"], ["phone", "light"], ["small", "dark"], ["wide", "dark"]]) {
  const t = `${kind}-${theme}`;
  await step(`tonos ${t}`, async () => {
    const p = await open(kind, theme, `/theme-gallery/${theme}/v-tonos`);
    await p.getByRole("button", { name: /^Ver tonos de / }).first().waitFor({ timeout: 8000 });
    await width(p, `lista ${t}`);
    await shot(p, `tonos-lista-${t}`, true);
    const rows = await p.getByRole("button", { name: /^Ver tonos de / }).evaluateAll((els) => els.map((e) => `${e.getAttribute("aria-label")} => «${e.innerText.replace(/\n/g, " ")}» ${e.getBoundingClientRect().width.toFixed(0)}px`));
    console.log("BOTONES", t, rows.join(" | "));
    await p.getByRole("button", { name: /^Ver tonos de Gracia/ }).click(); await p.waitForTimeout(900);
    await width(p, `hoja-gracia ${t}`); await shot(p, `tonos-hoja-gracia-${t}`);
    await sheetBottom(p); await shot(p, `tonos-hoja-gracia-abajo-${t}`);
    await p.evaluate(() => { const d = document.querySelector("[role=dialog] .overflow-y-auto"); if (d) d.scrollTop = 0; });
    await p.getByRole("button", { name: /^G, 3 veces/ }).click(); await p.waitForTimeout(500); await shot(p, `tonos-hoja-gracia-elegido-G-${t}`);
    await p.getByRole("button", { name: "Listo", exact: true }).last().click(); await p.waitForTimeout(700);
    await shot(p, `tonos-lista-tras-G-${t}`);
    await p.getByRole("button", { name: /^Ver tonos de Ven a reinar/ }).click(); await p.waitForTimeout(900);
    await width(p, `hoja-ven ${t}`); await shot(p, `tonos-hoja-nunca-dirigida-${t}`);
    await p.keyboard.press("Escape"); await p.waitForTimeout(700);
    await p.getByRole("button", { name: /^Ver tonos de Mi refugio/ }).click(); await p.waitForTimeout(900);
    await width(p, `hoja-refugio ${t}`); await shot(p, `tonos-hoja-refugio-${t}`);
    await sheetBottom(p); await shot(p, `tonos-hoja-refugio-abajo-${t}`);
    await p.context().close();
  });
}
// The exact change lines as the web shows them: the setlist email («Qué cambió»), rendered by the template gallery.
const dir = ".preview-emails";
if (existsSync(dir)) {
  console.log("EMAILS", readdirSync(dir).join(" "));
  for (const [kind, theme] of [["phone", "dark"], ["phone", "light"], ["small", "light"], ["wide", "light"]]) {
    for (const f of readdirSync(dir).filter((f) => /setlist-changed|cambi/i.test(f))) {
      await step(`email ${f} ${kind}`, async () => {
        const c = await b.newContext({ ...KIND[kind], colorScheme: theme }); const p = await c.newPage();
        await p.goto("file://" + resolve(dir, f)); await p.waitForTimeout(500);
        const w = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
        console.log(w[0] > w[1] ? "DESBORDA" : "ancho ok", "email", f, kind, w);
        await shot(p, `email-${f.replace(/\.html$/, "")}-${kind}-${theme}`, true); await c.close();
      });
    }
  }
}
await b.close();
