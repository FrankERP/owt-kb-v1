import { chromium, devices } from "@playwright/test";
import { mkdirSync } from "node:fs";
const out = "shots-out"; mkdirSync(out, { recursive: true });
const root = "http://localhost:3000";
const b = await chromium.launch();
const KIND = {
  phone: { ...devices["iPhone 13"] },
  small: { viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
  side: { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
  tablet: { viewport: { width: 768, height: 1024 }, hasTouch: true },
  wide: { viewport: { width: 1440, height: 900 } },
};
async function open(kind, theme, path) {
  const c = await b.newContext({ ...KIND[kind], colorScheme: theme });
  const p = await c.newPage();
  p.on("pageerror", (e) => console.log("PAGEERROR", kind, path, String(e).split("\n")[0]));
  await p.route("**/api/**", (r) => r.request().url().includes("/api/auth/session")
    ? r.fulfill({ json: { user: { name: "Ana", alias: "Ana", role: "member", sanityId: "m1" }, expires: "2099-01-01" } }) : r.fulfill({ json: {} }));
  await p.route(/_next\/image|ytimg/, (r) => r.abort());
  await p.goto(root + path); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(1200);
  const w = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  console.log(w[0] > w[1] ? "DESBORDA" : "ancho ok", kind, path, w);
  return p;
}
const shot = (p, n, full = false) => p.screenshot({ path: `${out}/${n}.jpg`, type: "jpeg", quality: 70, fullPage: full });
async function step(n, f) { try { await f(); } catch (e) { console.log("STEP FAILED", n, String(e).split("\n").slice(0, 3).join(" | ")); } }
const g = (t, v) => `/theme-gallery/${t}/${v}`;
for (const [kind, theme] of [["phone", "dark"], ["phone", "light"], ["small", "dark"], ["side", "dark"], ["tablet", "light"], ["wide", "dark"]]) {
  const t = `${kind}-${theme}`;
  await step(`cancion ${t}`, async () => {
    const p = await open(kind, theme, g(theme, "v-cancion"));
    await shot(p, `cancion-${t}`);
    const tab = p.getByRole("button", { name: /^Letra, / }).first(); const nav = { innerText: () => tab.getAttribute("aria-label") };
    console.log("NAV", t, (await nav.innerText()).replace(/\n/g, " | "));
    await p.mouse.wheel(0, 500); await p.waitForTimeout(700); await shot(p, `cancion-baja-${t}`);
    await tab.click(); await p.waitForTimeout(600); await shot(p, `cancion-menu-${t}`);
    await p.getByRole("menuitemradio", { name: /^Puente/ }).or(p.getByRole("menuitem", { name: /^Puente/ })).first().click(); await p.waitForTimeout(500); await shot(p, `cancion-salto-${t}`);
    await p.waitForTimeout(1600);
    console.log("NAV2", t, (await nav.innerText()).replace(/\n/g, " | "));
    await p.getByRole("button", { name: /Tamaño de letra/ }).first().click(); await p.waitForTimeout(600); await shot(p, `cancion-aa-${t}`);
    await p.context().close();
  });
}
for (const [kind, theme] of [["phone", "dark"], ["small", "light"], ["wide", "dark"]]) {
  const t = `${kind}-${theme}`;
  await step(`reglas ${t}`, async () => {
    const p = await open(kind, theme, g(theme, "v-reglas")); await shot(p, `reglas-${t}`, true);
    await p.getByLabel("Instrumento", { exact: true }).first().selectOption("EG", { force: true }); await p.getByLabel("Cuántas personas", { exact: true }).first().selectOption("2", { force: true });
    for (const n of ["Ana", "Bruno"]) await p.getByRole("radiogroup", { name: new RegExp(`^${n} en EG`) }).getByText("Primero").click();
    await p.waitForTimeout(400); await shot(p, `reglas-llena-${t}`, true);
    await p.getByRole("button", { name: "Agregar instrumento" }).click(); await p.waitForTimeout(400); await shot(p, `reglas-repetida-${t}`, true);
    await p.context().close();
  });
  await step(`programa ${t}`, async () => {
    const p = await open(kind, theme, g(theme, "v-programa"));
    await p.getByRole("button", { name: "Bajar Dinámica" }).click(); await p.waitForTimeout(400); await shot(p, `programa-${t}`);
    await p.context().close();
  });
  await step(`roles ${t}`, async () => {
    const p = await open(kind, theme, g(theme, "v-roles")); await shot(p, `roles-${t}`);
    if (kind !== "wide") { await p.getByText("Banda y cabina").click(); await p.waitForTimeout(500); await shot(p, `roles-banda-${t}`); }
    await p.context().close();
  });
  await step(`android ${t}`, async () => { const p = await open(kind, theme, "/android"); await shot(p, `android-${t}`, true); await p.context().close(); });
}
await b.close();
