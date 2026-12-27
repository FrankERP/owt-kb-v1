import { chromium, devices } from "@playwright/test";
import { mkdirSync } from "node:fs";
const out = "shots-out"; mkdirSync(out, { recursive: true });
const b = await chromium.launch();
const KIND = {
  phone: { ...devices["iPhone 13"], viewport: { width: 390, height: 1700 } },
  small: { viewport: { width: 320, height: 1700 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
  tablet: { viewport: { width: 768, height: 1024 }, hasTouch: true },
  wide: { viewport: { width: 1440, height: 900 } },
  mid: { viewport: { width: 1280, height: 800 } },
};
for (const [kind, theme] of [["phone", "dark"], ["phone", "light"], ["small", "dark"], ["tablet", "light"], ["mid", "dark"], ["wide", "light"], ["wide", "dark"]]) {
  try {
    const c = await b.newContext({ ...KIND[kind], colorScheme: theme });
    const p = await c.newPage();
    p.on("pageerror", (e) => console.log("PAGEERROR", kind, String(e).split("\n")[0]));
    await p.route("**/api/**", (r) => r.fulfill({ json: {} }));
    await p.goto(`http://localhost:3000/theme-gallery/${theme}/v-roles`); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(1200);
    const over = await p.evaluate(() => Array.from(document.querySelectorAll("[data-roles-service] *")).filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && !e.classList.contains("sr-only") && getComputedStyle(e).display !== "inline").map((e) => e.textContent));
    console.log("SIZE", kind, theme, JSON.stringify(over));
    await p.screenshot({ path: `${out}/${kind}-${theme}.jpg`, type: "jpeg", quality: 75 });
    if (kind === "wide" && theme === "dark") { await p.getByRole("radio", { name: "Cuadrícula" }).click(); await p.waitForTimeout(400); await p.screenshot({ path: `${out}/${kind}-${theme}-cuadricula.jpg`, type: "jpeg", quality: 75 }); }
    await c.close();
  } catch (e) { console.log("STEP FAILED", kind, theme, String(e).split("\n").slice(0, 3).join(" | ")); }
}
await b.close();
