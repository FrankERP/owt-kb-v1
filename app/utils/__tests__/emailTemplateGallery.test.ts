// Renders every notification template once and asserts the email-client
// constraints hold across ALL of them, not just the cases the per-template unit
// tests happen to cover.
//
// The per-template tests check behaviour (does the Mov. column disappear, does a
// one-song run render plain). This checks the constraints that are easy to break
// anywhere and that no single behavioural test owns: table-based layout, bgcolor
// on cells, no <style> block, no flexbox or grid, no remote images, no web fonts.
// Spec §6 makes those hard requirements because they are what keeps a dark email
// legible in Gmail and Apple Mail.
//
// Set PREVIEW_EMAILS=1 to also write the rendered HTML to .preview-emails/ (which
// is gitignored) plus an index framing each one with its subject line — that is
// what you forward to settle the two behaviours §6 flags as reasoned-but-unverified:
// Outlook/Windows and the key pills, and the four-column table on a narrow phone.
//
//   PREVIEW_EMAILS=1 npx vitest run app/utils/__tests__/emailTemplateGallery.test.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

// `assignmentEmail` reaches the transport and the Sanity client at module load —
// `email` -> `deliveryFirewall` -> `server-only` (which resolves only inside
// Next's bundler), and `serverClient` -> `sanity/env` (which asserts its
// variables on import). Nothing here sends or reads, so both are stubbed, the
// same way `assignmentEmail.test.ts` does it.
vi.mock("../email", () => ({ sendEmail: vi.fn(), SEND_CONCURRENCY: 8, SEND_TIMEOUT_MS: 20_000 }));
vi.mock("../push", () => ({ sendPush: vi.fn() }));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: vi.fn() } }));
vi.mock("@/sanity/lib/operationalClient", () => ({
  operationalClient: { fetch: vi.fn() },
  rawIntegrityClient: { fetch: vi.fn() },
}));

const { buildAssignmentEmail, buildBatchAssignmentEmail } = await import("../assignmentEmail");
const { buildGroupedEmail } = await import("../notificationEmail");
const { buildProposalEmail } = await import("../proposalNotify");
type Line = import("../outboxClassify").Line;

const titles = new Map([
  ["s1", "Abres Camino"],
  ["s2", "Santo"],
  ["s3", "Digno Es El Cordero"],
  ["s4", "Cuán Grande Es Él"],
  ["s5", "Al Que Está Sentado En El Trono"],
  ["s6", "Renuévame"],
]);

const song = (ref: string, key: string, group: number | null = null) => ({
  _key: `k-${ref}`, ref, key, group,
});

const SUNDAY = "2026-08-09";
const SATURDAY = "2026-08-15";

const line = (over: Partial<Line> & Pick<Line, "kind">): Line => ({
  serviceDate: SUNDAY, roleType: "sunday_role", before: [], after: [], ...over,
});

// Quoted-printable encoder for the .eml sidecars (RFC 2045).
function quotedPrintable(s: string): string {
    // Encode first, THEN wrap on token boundaries. Wrapping on a raw character
    // count splits an =XX triplet in half — `—` is =E2=80=94, and a break after
    // `=E2=` yields `â= 80` in the client. The first version of this helper did
    // exactly that, and the corruption looked like a template bug.
    const tokens: string[] = [];
    for (const byte of Buffer.from(s, "utf8")) {
      const printable = byte >= 0x20 && byte <= 0x7e && byte !== 0x3d; // `=` must escape
      tokens.push(printable ? String.fromCharCode(byte) : `=${byte.toString(16).toUpperCase().padStart(2, "0")}`);
    }
    const lines: string[] = [];
    let line = "";
    for (const t of tokens) {
      // 75, so the line plus its trailing soft-break `=` stays inside the
      // 76-character limit RFC 2045 sets.
      if (line.length + t.length > 75) {
        lines.push(line);
        line = "";
      }
      line += t;
    }
    lines.push(line);
    return lines.join("=\r\n");
  }

const gallery: { file: string; label: string; subject: string; html: string }[] = [];
const add = (file: string, label: string, built: { subject: string; html: string }) => {
  gallery.push({ file, label, ...built });
  return built;
};

add("01-assigned.html", "Nueva asignación", buildGroupedEmail(
  { name: "Anel", lines: [line({ kind: "assigned", after: ["Líder"] })] }, titles));

// Three of the five seat paths do not sing, so the copy must read "Sirves como".
add("02-assigned-instrument.html", "Nueva asignación (instrumento)", buildGroupedEmail(
  { name: "Beto", lines: [line({ kind: "assigned", after: ["Bajo"] })] }, titles));

add("03-removed.html", "Ya no participas", buildGroupedEmail(
  { name: "Carla", lines: [line({ kind: "removed", before: ["BGV"] })] }, titles));

add("04-role-changed.html", "Tu rol cambió", buildGroupedEmail(
  { name: "Diego", lines: [line({ kind: "roleChanged", before: ["BGV"], after: ["Líder"] })] }, titles));

add("05-setlist-ready.html", "Setlist listo (sin columna Mov.)", buildGroupedEmail(
  { name: "Elena", lines: [line({
    kind: "setlistReady", beforeSongs: [],
    songs: [song("s1", "G"), song("s2", "D", 0), song("s3", "D", 0), song("s4", "A")],
  })] }, titles));

// The hard case, every marker at once: s1 holds (dash), s5 is new, s3 moves up,
// s4 is re-keyed and moves down, s2 departs, and s3+s6 form a NEW medley.
add("06-setlist-changed.html", "El setlist cambió (todos los marcadores)", buildGroupedEmail(
  { name: "Elena", lines: [line({
    kind: "setlistChanged",
    beforeSongs: [song("s1", "G"), song("s2", "E"), song("s3", "D"), song("s4", "A")],
    songs: [song("s1", "G"), song("s5", "C"), song("s3", "D", 0), song("s6", "D", 0), song("s4", "B")],
  })] }, titles));

add("07-one-song-group.html", "Grupo de una canción (debe verse normal)", buildGroupedEmail(
  { name: "Elena", lines: [line({
    kind: "setlistReady", beforeSongs: [],
    songs: [song("s1", "G", 0), song("s2", "D", 1), song("s3", "D", 1)],
  })] }, titles));

add("08-lead-notes.html", "Mensajes de la propuesta", buildGroupedEmail(
  { name: "Admin", lines: [line({
    kind: "leadNotes", roleType: null,
    notes: "Bajé la tonalidad de Santo a D. Ensayo el jueves 7pm.",
  })] }, titles));

add("09-grouped.html", "Novedades de tus servicios (agrupado)", buildGroupedEmail(
  { name: "Anel", lines: [
    line({ kind: "roleChanged", before: ["BGV"], after: ["Líder"] }),
    line({ kind: "setlistChanged",
      beforeSongs: [song("s1", "G"), song("s2", "E")],
      songs: [song("s2", "E"), song("s1", "G"), song("s4", "A")] }),
    line({ kind: "assigned", serviceDate: SATURDAY, roleType: "saturday_role", after: ["Teclado"] }),
  ] }, titles));

add("10-long-titles.html", "Títulos largos (ajuste en móvil)", buildGroupedEmail(
  { name: "Anel", lines: [line({
    kind: "setlistChanged",
    beforeSongs: [song("s5", "G")],
    songs: [song("s5", "G#m"), song("s3", "Bb")],
  })] }, titles));

add("11-publish-single.html", "Publicación: un servicio",
  buildAssignmentEmail({ name: "Anel", roles: ["Líder", "Guitarra"], type: "sunday_role", date: SUNDAY }));

add("12-publish-batch.html", "Publicación: varios servicios",
  buildBatchAssignmentEmail({ name: "Anel", items: [
    { type: "sunday_role", date: SUNDAY, roles: ["Líder"] },
    { type: "saturday_role", date: SATURDAY, roles: ["BGV", "Pandero"] },
    { type: "sunday_role", date: "2026-08-23", roles: ["Guitarra"] },
  ] }));

add("13-proposal.html", "Nueva propuesta (tabla + notas, sin Mov.)", buildProposalEmail({
  leadName: "Frank",
  serviceType: "sunday",
  serviceDate: SUNDAY,
  songs: [song("s1", "G"), song("s2", "D", 0), song("s3", "D", 0), song("s4", "A")],
  titles,
  notes: "Bajé la tonalidad de Santo a D.\nEnsayo el jueves 7pm.",
}));

// Jóvenes (ADR-0089): the same shell and palette, its own eyebrow and footer reason.
const { buildAssignedEmail, buildMusicEmail, buildPartReminderEmail } = await import("../ministryEventEmail");
const JOVENES_MEETING = { id: "x.0f8e6a52-1c1b-4d7e-9a43-6a2b1c0d9e11", date: SATURDAY, time: "18:10", arrival: "17:30", place: "Oasis Tlalpan", title: null, kind: "saturday" };
const JOVENES_LINKS = { link: "https://owt.test/jovenes/reunion/0f8e6a52-1c1b-4d7e-9a43-6a2b1c0d9e11", settingsLink: "https://owt.test/me/ajustes" };

add("14-jovenes-te-toca.html", "Jóvenes: te toca (dos partes, con compañero)", buildAssignedEmail({
  name: "Beto",
  meeting: JOVENES_MEETING,
  roles: [
    { kind: "part", id: "dinamica1", label: "Dinámica 1", partnerNames: ["Carla"] },
    { kind: "seat", id: "comparte", label: "comparte", partnerNames: [] },
    { kind: "line", id: "k1", label: "Anuncios", partnerNames: [] },
  ],
  moved: false,
  ...JOVENES_LINKS,
}));

add("15-jovenes-musica.html", "Jóvenes: piden música de alabanza (con nota)", buildMusicEmail({
  meeting: JOVENES_MEETING,
  part: "oracion",
  asks: true,
  note: "Algo suave, sin letra.",
  who: ["Beto"],
  ...JOVENES_LINKS,
}));

add("16-jovenes-musica-retirada.html", "Jóvenes: ya no piden música", buildMusicEmail({
  meeting: JOVENES_MEETING,
  part: "platica",
  asks: false,
  note: null,
  who: [],
  ...JOVENES_LINKS,
}));

add("17-jovenes-recordatorio.html", "Jóvenes: recordatorio a dos semanas (dos partes, con compañero)", buildPartReminderEmail({
  name: "Beto",
  meeting: JOVENES_MEETING,
  days: 14,
  fill: [
    { part: "dinamica1", gaps: ["note"], partnerNames: ["Carla"] },
    { part: "platica", gaps: ["note", "music"], partnerNames: [] },
  ],
  assign: [],
  ...JOVENES_LINKS,
}));

add("18-jovenes-recordatorio-encargado.html", "Jóvenes: recordatorio a una semana (partes sin responsable)", buildPartReminderEmail({
  name: "Nidia",
  meeting: JOVENES_MEETING,
  days: 7,
  fill: [],
  assign: ["oracion", "dinamica2"],
  ...JOVENES_LINKS,
}));

// «Sirves mañana» (ADR-0080, addendum of 2026-11-19): the day-before reminder by email.
const { buildServiceEveEmail } = await import("../serviceEveReminder");
const EVE_LINKS = { link: "https://owt.test/", settingsLink: "https://owt.test/me/ajustes" };

add("19-sirves-manana.html", "Sirves mañana (un servicio, con setlist)", buildServiceEveEmail({
  name: "Anel Luján",
  items: [{
    label: "Domingo 16 ago",
    time: "11:00",
    roles: ["Líder", "Guitarra"],
    songs: [
      { title: "Grande y fuerte", key: "Bb" },
      { title: "Santo", key: "D" },
      { title: "Way Maker", key: null },
    ],
  }],
  ...EVE_LINKS,
}));

add("20-sirves-manana-dos.html", "Sirves mañana (dos servicios, uno sin setlist)", buildServiceEveEmail({
  name: "Beto",
  items: [
    { label: "Domingo 16 ago · Bautizos · 09:00", time: null, roles: ["BGV"], songs: [] },
    { label: "Domingo 16 ago", time: "11:00", roles: ["Coro"], songs: [{ title: "Santo", key: "D" }] },
  ],
  ...EVE_LINKS,
}));

// A group's classes (ADR-0089, addendum of 2026-11-25): a change of someone's classes, and the reminder.
const { buildClassChangeEmail, buildClassReminderEmail } = await import("../ministryEventEmail");
const CLASS = {
  id: "x.0f8e6a52-1c1b-4d7e-9a43-6a2b1c0d9e12",
  group: "otro-nivel",
  series: "El Caos Dentro de Mi",
  label: "Cap 7",
  date: "2026-11-29",
  time: "11:40",
  place: "Oasis Tepepan",
};
const CLASS_LINKS = { link: "https://owt.test/jovenes/reunion/0f8e6a52-1c1b-4d7e-9a43-6a2b1c0d9e12", settingsLink: "https://owt.test/me/ajustes" };

add("21-clase-te-toca.html", "Clases: te toca dar la clase", buildClassChangeEmail({
  name: "Marisela",
  group: "otro-nivel",
  changes: [{ kind: "added", now: { ...CLASS, label: "Cap 6" } }],
  ...CLASS_LINKS,
}));

add("22-clase-cambio-rol.html", "Clases: cambió tu rol (se recorrió, una clase quitada)", buildClassChangeEmail({
  name: "Jaime",
  group: "otro-nivel",
  changes: [
    { kind: "changed", was: CLASS, now: { ...CLASS, date: "2026-12-06" } },
    { kind: "removed", was: { ...CLASS, label: "Cap 9", date: "2026-12-13" } },
  ],
  ...CLASS_LINKS,
}));

add("23-clase-recordatorio.html", "Clases: recordatorio a una semana (con notas)", buildClassReminderEmail({
  name: "Jaime",
  line: CLASS,
  notes: "Cierre libro",
  days: 7,
  partnerNames: [],
  ...CLASS_LINKS,
}));

describe("email template gallery", () => {
  it("renders every template without throwing", () => {
    expect(gallery).toHaveLength(23);
    for (const g of gallery) expect(g.html.length).toBeGreaterThan(200);
  });

  // Spec §6: these are hard requirements, not preferences. Each one is a way a
  // dark email silently degrades in a real client.
  it.each(gallery.map((g) => [g.label, g] as const))(
    "%s obeys the email-client constraints",
    (_label, g) => {
      // §6 requires bgcolor on EVERY cell, not just the body — that is what keeps
      // a dark email dark in Gmail and Apple Mail. Asserting the document merely
      // contains one bgcolor would pass with a single attribute on the outer
      // table and 180 bare cells, so count the cells that lack it.
      const cells = g.html.match(/<td[^>]*>/g) ?? [];
      expect(cells.length).toBeGreaterThan(0);
      expect(cells.filter((c) => !c.includes("bgcolor="))).toEqual([]);

      // Declares the palette so a themeing client does not remap it. The email
      // is light BECAUSE Outlook for Mac remapped every dark surface to slate
      // grey and no cascade-level fix survived; light is the direction client
      // transforms are built to handle.
      expect(g.html).toContain('name="color-scheme" content="light"');
      expect(g.html).toContain('name="supported-color-schemes" content="light"');

      // §6 forbids DEPENDING on a stylesheet, not using one. The single <style>
      // block is the dark-mode opt-out, and it must stay pure enhancement: only
      // background-color declarations, nothing structural. A client that drops it
      // renders exactly what it rendered before, because every colour is also
      // inline and on bgcolor.
      const styles = g.html.match(/<style>([\s\S]*?)<\/style>/g) ?? [];
      expect(styles).toHaveLength(1);
      const css = styles[0] ?? "";
      for (const structural of ["width", "display", "padding", "margin", "position", "float", "font"]) {
        expect(css).not.toContain(`${structural}:`);
      }
      expect(css.replace(/background-color:/g, "")).not.toContain("color:"); // no foreground rules
      // Nothing outside the opt-out block: no second stylesheet, no @import.
      expect(g.html).not.toContain("@import");
      expect(g.html).not.toContain("display:flex");     // Outlook has no flexbox
      expect(g.html).not.toContain("display:grid");
      expect(g.html).not.toMatch(/<img[^>]+src="https?:/); // no remote images
      expect(g.html).not.toMatch(/@import|fonts\.googleapis/); // no web fonts
      expect(g.html).toContain("<table");                // table-based layout
    },
  );

  // The first version of this encoder wrapped on a raw character count and split
  // =XX triplets, so an em dash arrived as `â= 80`. Decoding must return the exact
  // input, and no line may end mid-escape.
  it("quoted-printable survives multi-byte characters at any line boundary", () => {
    const decode = (enc: string) =>
      Buffer.from(
        enc.replace(/=\r\n/g, "").replace(/=([0-9A-F]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16))),
        "binary",
      ).toString("utf8");

    // Shift the multi-byte character across every offset near the wrap column, so
    // one of these lands exactly where a naive wrapper would cut the triplet.
    for (let pad = 60; pad < 90; pad++) {
      const src = `${"x".repeat(pad)}— ▲ ▼ Cuán cambió ñ`;
      const enc = quotedPrintable(src);
      expect(decode(enc)).toBe(src);
      for (const l of enc.split("=\r\n")) expect(l.length).toBeLessThanOrEqual(75);
      expect(enc).not.toMatch(/=[0-9A-F]?=\r\n/);
    }
  });

  it("proposal summary reuses the setlist table without a Mov. column", () => {
    const g = gallery.find((x) => x.file === "13-proposal.html");
    expect(g?.html).toContain("Abres Camino");
    expect(g?.html).toContain("Medley");
    expect(g?.html).toContain("Notas del líder");
    expect(g?.html).toContain("white-space:pre-wrap");
    expect(g?.html).not.toContain("Mov.");
  });

  it("never says Cantas como — three of five seat paths do not sing", () => {
    for (const g of gallery) expect(g.html).not.toContain("Cantas");
  });

  it("uses the app's word for a group and never popurrí", () => {
    for (const g of gallery) expect(g.html.toLowerCase()).not.toContain("popurr");
  });

  it("interpolates no content into any subject line", () => {
    // A subject is a constant plus a formatted date. No song title, seat label or
    // member name may leak in — that is what keeps a subject unbreakable.
    for (const g of gallery) {
      for (const title of titles.values()) expect(g.subject).not.toContain(title);
      for (const seat of ["Líder", "BGV", "Bajo", "Teclado", "Guitarra"]) {
        expect(g.subject).not.toContain(seat);
      }
      expect(g.subject).not.toContain("Anel");
    }
  });

  it("writes the preview gallery when PREVIEW_EMAILS=1", () => {
    if (!process.env.PREVIEW_EMAILS) return;
    const out = ".preview-emails";
    mkdirSync(out, { recursive: true });
    for (const g of gallery) writeFileSync(join(out, g.file), g.html, "utf8");

    // Also emit RFC-822 messages. Opening one in Outlook for Windows renders it
    // through the same Word engine a received message uses, which settles §6's
    // remaining unverified behaviour (border-radius and padding on the key pills)
    // without needing SMTP credentials or sending anything.
    //
    // quoted-printable, not 8bit: the templates carry accented Spanish and the
    // ▲/▼ glyphs, and a raw 8-bit body is exactly what some clients mangle into
    // mojibake — which would look like a template bug rather than a transfer
    // encoding one.
    const qp = quotedPrintable;
    const b64 = (s: string) => `=?utf-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
    for (const g of gallery) {
      const eml = [
        "MIME-Version: 1.0",
        "From: Oasis Worship Team <contacto@example.org>",
        "To: Prueba <preview@example.com>",
        `Subject: ${b64(g.subject)}`,
        "Content-Type: text/html; charset=utf-8",
        "Content-Transfer-Encoding: quoted-printable",
        "",
        qp(g.html),
      ].join("\r\n");
      writeFileSync(join(out, g.file.replace(/\.html$/, ".eml")), eml, "utf8");
    }
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    writeFileSync(join(out, "index.html"), `<!doctype html><meta charset="utf-8">
<title>Vista previa de correos</title>
<style>
 body{background:#010B17;color:#D7E7F6;font:15px/1.5 system-ui,sans-serif;margin:0;padding:28px}
 h1{font-size:16px;letter-spacing:.14em;text-transform:uppercase;color:#7F94A8}
 .c{margin:24px 0;border:1px solid #12C8F4;border-radius:6px;overflow:hidden}
 .h{background:#0D2234;padding:12px 16px}
 .l{color:#12C8F4;font-weight:600}
 .s{color:#7F94A8;font-size:13px;margin-top:4px}
 .s b{color:#D7E7F6}
 iframe{width:100%;height:620px;border:0;border-top:1px solid #12C8F4;display:block;background:#010B17}
</style>
<h1>Vista previa de correos — ${gallery.length} plantillas</h1>
${gallery.map((g) => `<div class="c"><div class="h"><div class="l">${esc(g.label)}</div>
<div class="s">Asunto: <b>${esc(g.subject)}</b></div></div>
<iframe src="./${g.file}" title="${esc(g.label)}"></iframe></div>`).join("\n")}`, "utf8");
    expect(gallery.length).toBeGreaterThan(0);
  });
});
