import { chromium, devices } from "@playwright/test";
import { mkdirSync } from "node:fs";
const out = "shots-out"; mkdirSync(out, { recursive: true });
const base = "http://localhost:3000/theme-gallery";
const CH = (t) => `# Verso 1\n[${t}]Primera línea de ${t}\nsegunda [F#m]línea más [D]larga\n\n# Coro\n` + Array.from({ length: 30 }, (_, i) => `[${t}]Línea ${i + 1} del [D]coro que se can[E/G#]ta`).join("\n");
const SONG = { s1: ["Gracia sin fin (Endless Grace)", "A"], s2: ["Ven a reinar", "D"], s3: ["Fuego nuevo", "E"], s4: ["Mi refugio", "C"] };
const b = await chromium.launch();
async function ctx(kind, theme) {
  const c = await b.newContext(kind === "phone" ? { ...devices["iPhone 13"], colorScheme: theme } : { viewport: { width: kind === "wide" ? 1440 : 1024, height: 900 }, colorScheme: theme });
  const p = await c.newPage();
  await p.route("**/api/**", (r) => {
    const m = r.request().url().match(/api\/song\/(s\d)/);
    if (m) { const [title, key] = SONG[m[1]]; return r.fulfill({ json: { _id: m[1], title, author: "Equipo Oasis", slug: m[1], key, bpm: "72", chords: [{ key, content: CH(key) }] } }); }
    if (r.request().url().includes("/api/auth/session")) return r.fulfill({ json: { user: { name: "Ana", alias: "Ana", role: "member", sanityId: "m1" }, expires: "2099-01-01" } });
    if (r.request().url().includes("/api/me/songs")) return r.fulfill({ json: [{ _id: "s1", title: "Gracia sin fin", author: "Equipo Oasis", key: "A", previous_keys: ["G", "A"] }, { _id: "s9", title: "Abre mis ojos", author: "Equipo Oasis", key: "Bb", previous_keys: [] }, { _id: "s8", title: "Aleluya al Rey", author: "Voces de Sion", key: "F#", previous_keys: ["E"] }] });
    return r.fulfill({ json: {} });
  });
  await p.route(/_next\/image|ytimg/, (r) => r.abort());
  return p;
}
const shot = (p, n, full = false) => p.screenshot({ path: `${out}/${n}.jpg`, type: "jpeg", quality: 70, fullPage: full });
async function step(n, f) { try { await f(); } catch (e) { console.log("STEP FAILED", n, String(e).split("\n")[0]); } }
for (const theme of ["dark", "light"]) {
  const p = await ctx("phone", theme);
  const go = async (v) => { await p.goto(`${base}/${theme}/${v}`); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(1200); };
  await step("cancion", async () => {
    await go("v-cancion"); await shot(p, `web-cancion-${theme}`); await shot(p, `web-cancion-larga-${theme}`, true);
    await p.getByRole("button", { name: /subir|medio tono|más agudo/i }).first().click(); await p.waitForTimeout(400); await shot(p, `web-cancion-mas-${theme}`);
    const w = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); console.log("ancho", theme, w);
    await p.getByRole("button", { name: "Atril" }).first().click(); await p.waitForTimeout(700); await shot(p, `web-atril-primera-${theme}`);
    await p.waitForTimeout(3300); await shot(p, `web-atril-${theme}`);
    await p.keyboard.press("PageDown"); await p.waitForTimeout(700); await shot(p, `web-atril-hoja2-${theme}`);
    for (let i = 0; i < 4; i++) { await p.keyboard.press("PageDown"); await p.waitForTimeout(600); } await shot(p, `web-atril-sigue-${theme}`);
    await p.goBack(); await p.waitForTimeout(500); await shot(p, `web-atril-cerrado-${theme}`);
  });
  for (const v of ["v-inicio", "v-propuesta", "v-cambios", "v-calendario"]) await step(v, async () => { await go(v); await shot(p, `web-${v.slice(2)}-${theme}`, true); });
  await step("agregar", async () => { await go("v-propuesta"); await p.getByRole("button", { name: /agregar canci/i }).first().click(); await p.waitForTimeout(900); await shot(p, `web-agregar-${theme}`); });
  for (const v of ["controls", "nav"]) await step(v, async () => { await go(v); await shot(p, `web-${v}-${theme}`, true); });
  await p.context().close();
  for (const kind of ["wide", "laptop"]) {
    const d = await ctx(kind, theme);
    const g = async (v) => { await d.goto(`${base}/${theme}/${v}`); await d.evaluate(() => document.fonts.ready); await d.waitForTimeout(1200); };
    await step("cal", async () => { await g("v-calendario"); await shot(d, `esc-${kind}-calendario-${theme}`); await d.getByRole("radio", { name: /mes/i }).first().click(); await d.waitForTimeout(600); await shot(d, `esc-${kind}-mes-${theme}`); });
    if (kind === "wide") for (const v of ["v-cancion", "v-inicio", "planner", "nav"]) await step(v, async () => { await g(v); await shot(d, `esc-${v.replace("v-", "")}-${theme}`); });
    await d.context().close();
  }
}
await b.close();
