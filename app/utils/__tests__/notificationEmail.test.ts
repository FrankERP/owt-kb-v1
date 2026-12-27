// app/utils/__tests__/notificationEmail.test.ts
import { describe, expect, it, vi } from "vitest";

// notificationEmail.ts reuses escapeHtml/appBaseUrl from assignmentEmail.ts,
// which imports the real Sanity client at module scope for its send paths.
// That client asserts NEXT_PUBLIC_SANITY_DATASET/PROJECT_ID at import time
// (sanity/env.ts), so any test that reaches it — even transitively, even
// without calling it — needs the same stub assignmentEmail.test.ts already
// uses.
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: {}, writeClient: {} }));
// Same reason: assignmentEmail.ts also imports ./email, which imports the
// "server-only" package guard — unresolvable outside a Next.js server build.
vi.mock("../email", () => ({ sendEmail: vi.fn(), SEND_CONCURRENCY: 8, SEND_TIMEOUT_MS: 20_000 }));

import { buildGroupedEmail } from "../notificationEmail";
import type { Line } from "../outboxClassify";

const titles = new Map([["a", "Abres Camino"], ["b", "Santo"], ["c", "Digno Es"]]);
const song = (ref: string, key: string, group: number | null = null) =>
  ({ _key: `k${ref}`, ref, key, group });

const roleLine = (kind: Line["kind"], before: string[], after: string[]): Line =>
  ({ kind, serviceDate: "2026-08-09", roleType: "sunday_role", before, after });

describe("buildGroupedEmail", () => {
  it("uses a constant subject plus a date, with nothing interpolated from content", () => {
    const { subject } = buildGroupedEmail({ name: "Anel", lines: [roleLine("assigned", [], ["Líder"])] }, titles);
    expect(subject).toBe("Nueva asignación — Domingo 9 ago");
    expect(subject).not.toContain("Líder");
  });

  it("switches to the grouped subject for several lines", () => {
    const { subject } = buildGroupedEmail({
      name: "Anel",
      lines: [roleLine("assigned", [], ["Líder"]), roleLine("removed", ["BGV"], [])],
    }, titles);
    expect(subject).toBe("Novedades de tus servicios");
  });

  it("says 'Sirves como', never 'Cantas como'", () => {
    // Three of the five seat paths do not sing.
    const { html } = buildGroupedEmail({ name: "Anel", lines: [roleLine("assigned", [], ["Bajo"])] }, titles);
    expect(html).toContain("Sirves como");
    expect(html).not.toContain("Cantas");
  });

  it("renders no interpretive prose", () => {
    const line: Line = {
      kind: "setlistChanged", serviceDate: "2026-08-09", roleType: "sunday_role",
      before: [], after: [], beforeSongs: [song("a", "G")], songs: [song("c", "A"), song("a", "G")],
    };
    const { html } = buildGroupedEmail({ name: "Anel", lines: [line] }, titles);
    expect(html).not.toMatch(/Ahora abren con/);
    expect(html).not.toMatch(/No la ensayes/);
  });

  it("omits the movement column for a first setlist", () => {
    const line: Line = {
      kind: "setlistReady", serviceDate: "2026-08-09", roleType: "sunday_role",
      before: [], after: [], beforeSongs: [], songs: [song("a", "G")],
    };
    const { html } = buildGroupedEmail({ name: "Anel", lines: [line] }, titles);
    expect(html).not.toContain("Mov.");
  });

  it("shows the movement column and a dash for unmoved rows on a change", () => {
    const line: Line = {
      kind: "setlistChanged", serviceDate: "2026-08-09", roleType: "sunday_role",
      before: [], after: [],
      beforeSongs: [song("a", "G"), song("b", "D")],
      songs: [song("a", "G"), song("b", "D")],
    };
    const { html } = buildGroupedEmail({ name: "Anel", lines: [line] }, titles);
    expect(html).toContain("Mov.");
    expect(html).toContain("&ndash;");
  });

  it("uses the app's word for a medley and draws a one-song run as a single", () => {
    const line: Line = {
      kind: "setlistReady", serviceDate: "2026-08-09", roleType: "sunday_role",
      before: [], after: [], beforeSongs: [],
      songs: [song("a", "G", 0), song("b", "D", 0), song("c", "A", 1)],
    };
    const { html } = buildGroupedEmail({ name: "Anel", lines: [line] }, titles);
    expect(html).toContain("Medley");
    expect(html).not.toContain("Popurr");
    // Group 1 has a single member: rendered plain, so only ONE Medley label.
    expect(html.match(/Medley/g)).toHaveLength(1);
  });

  it("escapes song titles", () => {
    const line: Line = {
      kind: "setlistReady", serviceDate: "2026-08-09", roleType: "sunday_role",
      before: [], after: [], beforeSongs: [], songs: [song("x", "G")],
    };
    const { html } = buildGroupedEmail(
      { name: "Anel", lines: [line] },
      new Map([["x", "<script>alert(1)</script>"]]),
    );
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("renders the service date at local noon, never bare", () => {
    // A bare new Date(iso) would flip the day in America/Mexico_City.
    const { subject } = buildGroupedEmail({ name: "Anel", lines: [roleLine("assigned", [], ["Líder"])] }, titles);
    expect(subject).toContain("9 ago");
  });

  it("puts bgcolor on every cell so no client has to guess a surface colour", () => {
    const { html } = buildGroupedEmail({ name: "Anel", lines: [roleLine("assigned", [], ["Líder"])] }, titles);
    expect(html).toContain('bgcolor="#F4F7FA"');
    expect(html).not.toContain("display:flex");
    // The one <style> block restates each surface colour so a themeing client
    // has nothing to guess at. It is enhancement only: this assertion is what
    // guarantees the layout does not depend on it, since every colour remains
    // inline and on bgcolor.
    expect(html.replace(/<style>[\s\S]*?<\/style>/, "")).not.toContain("<style");
  });

  it("pins the exact movement colours: positive up, warning down, muted dash", () => {
    // before: [x, y, z] → after: [y, x, z] — y moves up, x moves down, z holds.
    const line: Line = {
      kind: "setlistChanged", serviceDate: "2026-08-09", roleType: "sunday_role",
      before: [], after: [],
      beforeSongs: [song("x", "G"), song("y", "D"), song("z", "A")],
      songs: [song("y", "D"), song("x", "G"), song("z", "A")],
    };
    const withXYZ = new Map([...titles, ["x", "X"], ["y", "Y"], ["z", "Z"]]);
    const { html } = buildGroupedEmail({ name: "Anel", lines: [line] }, withXYZ);
    expect(html).toContain('color:#127A45">▲1');
    expect(html).toContain('color:#9A6206">▼1');
    expect(html).toContain('color:#566B7F">&ndash;');
  });

  it("renders NUEVA and SALIÓ chips for an actually added and removed song", () => {
    const line: Line = {
      kind: "setlistChanged", serviceDate: "2026-08-09", roleType: "sunday_role",
      before: [], after: [],
      beforeSongs: [song("a", "G"), song("b", "D")],
      songs: [song("a", "G"), song("c", "A")],
    };
    const { html } = buildGroupedEmail({ name: "Anel", lines: [line] }, titles);
    expect(html).toContain(">NUEVA<");
    expect(html).toContain(">SALIÓ<");
  });

  it("escapes an injected payload in a role label (roleChanged before/after)", () => {
    const line = roleLine("roleChanged", ['<img src=x onerror=alert(1)>'], ["<b>Líder</b>"]);
    const { html } = buildGroupedEmail({ name: "Anel", lines: [line] }, titles);
    expect(html).not.toContain("<img src=x onerror=alert(1)>");
    expect(html).not.toContain("<b>Líder</b>");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("&lt;b&gt;Líder&lt;/b&gt;");
  });

  it("escapes an injected payload in lead notes", () => {
    const line: Line = {
      kind: "leadNotes", serviceDate: "2026-08-09", roleType: "sunday_role",
      before: [], after: [], notes: "<script>alert(2)</script>",
    };
    const { html } = buildGroupedEmail({ name: "Anel", lines: [line] }, titles);
    expect(html).not.toContain("<script>alert(2)</script>");
    expect(html).toContain("&lt;script&gt;alert(2)&lt;/script&gt;");
  });

  it("shows a non-empty movement cell for every row: up, down, same, new, gone", () => {
    // before: [x, y, z, w] → after: [y, x, z, n]; w departs, n arrives.
    const line: Line = {
      kind: "setlistChanged", serviceDate: "2026-08-09", roleType: "sunday_role",
      before: [], after: [],
      beforeSongs: [song("x", "G"), song("y", "D"), song("z", "A"), song("w", "E")],
      songs: [song("y", "D"), song("x", "G"), song("z", "A"), song("n", "C")],
    };
    const withAll = new Map([...titles, ["x", "X"], ["y", "Y"], ["z", "Z"], ["w", "W"], ["n", "N"]]);
    const { html } = buildGroupedEmail({ name: "Anel", lines: [line] }, withAll);
    // One row per movement kind, and every kind's marker is present exactly
    // once (five songs total: y=up, x=down, z=same, n=new, w=gone).
    expect(html).toContain("▲1");
    expect(html).toContain("▼1");
    expect(html).toContain("&ndash;");
    expect(html).toContain(">NUEVA<");
    expect(html).toContain(">SALIÓ<");
    // No movement <td> is left with an empty cell body.
    expect(html).not.toMatch(/font:13px monospace">\s*<\/td>/);
  });
});

describe("buildGroupedEmail — a worship night's song leaders", () => {
  const led = (ref: string, key: string, leads: string[], group: number | null = null) =>
    ({ ...song(ref, key, group), ...(leads.length ? { leads } : {}) });
  const leaderLine = (leads: string[], extra: Partial<Line> = {}): Line => ({
    kind: "setlistChanged", serviceDate: "2026-08-09", roleType: "special_role",
    before: [], after: [],
    beforeSongs: [song("a", "G"), song("b", "D"), song("c", "A")],
    songs: [led("a", "G", leads), led("b", "D", leads, 0), led("c", "A", [], 0)],
    ...extra,
  });
  const leaders = new Map([["m1", "Ani"], ["m2", "Beto"]]);

  it("names a song's leaders after its title", () => {
    const { html } = buildGroupedEmail({ name: "Anel", lines: [leaderLine(["m1", "m2"])] }, titles, leaders);
    expect(html).toContain("— dirige Ani y Beto");
    // Once per led song — both the single and the medley item — and never on
    // the song nobody leads.
    expect(html.match(/— dirige/g)).toHaveLength(2);
  });

  it("omits an id it cannot name, and says nothing when it can name nobody", () => {
    const one = buildGroupedEmail({ name: "Anel", lines: [leaderLine(["m1", "ghost"])] }, titles, leaders).html;
    expect(one).toContain("— dirige Ani<");
    expect(one).not.toContain("ghost");
    const none = buildGroupedEmail({ name: "Anel", lines: [leaderLine(["ghost"])] }, titles, leaders).html;
    expect(none).not.toContain("— dirige");
  });

  it("escapes a leader's name", () => {
    const { html } = buildGroupedEmail(
      { name: "Anel", lines: [leaderLine(["m1"])] },
      titles,
      new Map([["m1", "<b>Ani</b>"]]),
    );
    expect(html).not.toContain("<b>Ani</b>");
    expect(html).toContain("— dirige &lt;b&gt;Ani&lt;/b&gt;");
  });

  it("lists what changed in words before the table, on a change only (ADR-0106)", () => {
    const { html } = buildGroupedEmail({ name: "Anel", lines: [leaderLine(["m1"], { beforeSongs: [led("a", "E", ["m2"]), song("b", "D"), song("c", "A")] })] }, titles, leaders);
    expect(html).toContain("• Cambió el tono de");
    expect(html).toContain("de E a G");
    expect(html).toContain("de Beto a Ani");
    expect(html.indexOf("Cambió el tono")).toBeLessThan(html.indexOf("Canción</span>"));
    const ready = buildGroupedEmail({ name: "Anel", lines: [leaderLine(["m1"], { kind: "setlistReady", beforeSongs: [] })] }, titles, leaders).html;
    expect(ready).not.toContain("•");
  });

  it("never names a departed song's leaders", () => {
    // A `gone` row is built from the snapshot, whose leaders are no longer news.
    const line = leaderLine([], {
      beforeSongs: [led("a", "G", ["m1"]), led("x", "E", ["m2"])],
      songs: [song("a", "G")],
    });
    const { html } = buildGroupedEmail({ name: "Anel", lines: [line] }, new Map([...titles, ["x", "X"]]), leaders);
    expect(html).toContain(">SALIÓ<");
    expect(html).not.toContain("dirige");
  });

  it("renders byte-identical HTML without a leaders map", () => {
    // Every leaderless setlist, and every caller that passes no map, must mail
    // exactly what it mailed before leaders existed.
    const today = buildGroupedEmail({ name: "Anel", lines: [leaderLine([])] }, titles).html;
    const unnamed = buildGroupedEmail({ name: "Anel", lines: [leaderLine(["m1", "m2"])] }, titles).html;
    expect(unnamed).not.toContain("— dirige");
    expect(buildGroupedEmail({ name: "Anel", lines: [leaderLine([])] }, titles, leaders).html).toBe(today);
  });
});

describe("buildGroupedEmail — a special names itself", () => {
  const special = (kind: Line["kind"], extra: Partial<Line> = {}): Line => ({
    kind, serviceDate: "2026-10-03", roleType: "special_role", before: [], after: ["EG"],
    ...(kind === "setlistReady" ? { beforeSongs: [], songs: [song("a", "G")] } : {}),
    ...extra,
  });

  it("puts the special's name and time in a single line's subject", () => {
    const { subject } = buildGroupedEmail({
      name: "Frank",
      lines: [special("setlistReady", { serviceName: "CAMP - Set 2", serviceTime: "09:00" })],
    }, titles);
    expect(subject).toBe("Setlist listo — Sábado 3 oct · CAMP - Set 2 · 09:00");
  });

  it("gives every same-day special its own header, so the sections can be told apart", () => {
    const { html } = buildGroupedEmail({
      name: "Frank",
      lines: [
        special("assigned", { serviceName: "CAMP - Set 2", serviceTime: "09:00" }),
        special("assigned", { serviceName: "CAMP - Set 3", serviceTime: "12:30" }),
        special("setlistReady", { serviceName: "CAMP - Set 2", serviceTime: "09:00" }),
      ],
    }, titles);
    expect(html).toContain("Nueva asignación — Sábado 3 oct · CAMP - Set 2 · 09:00");
    expect(html).toContain("Nueva asignación — Sábado 3 oct · CAMP - Set 3 · 12:30");
    expect(html).toContain("Setlist listo — Sábado 3 oct · CAMP - Set 2 · 09:00");
  });

  it("escapes an admin-typed name in the body", () => {
    const { html, subject } = buildGroupedEmail({
      name: "Frank",
      lines: [special("assigned", { serviceName: "Set <b>1</b> & co" })],
    }, titles);
    expect(html).toContain("Set &lt;b&gt;1&lt;/b&gt; &amp; co");
    expect(html).not.toContain("<b>1</b>");
    // The subject is a header, not HTML: it carries the name as typed.
    expect(subject).toBe("Nueva asignación — Sábado 3 oct · Set <b>1</b> & co");
  });

  it("still marks a special whose name could not be read (a deleted role)", () => {
    const { subject } = buildGroupedEmail({ name: "Frank", lines: [special("removed", { before: ["EG"], after: [] })] }, titles);
    expect(subject).toBe("Ya no participas — Sábado 3 oct · Servicio especial");
  });

  it("leaves a weekend line exactly as it was", () => {
    const { subject } = buildGroupedEmail({ name: "Anel", lines: [roleLine("assigned", [], ["Líder"])] }, titles);
    expect(subject).toBe("Nueva asignación — Domingo 9 ago");
  });
});
