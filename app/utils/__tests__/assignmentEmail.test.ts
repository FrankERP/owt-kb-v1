// app/utils/__tests__/assignmentEmail.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const sendEmailMock = vi.fn();
vi.mock("../email", () => ({ sendEmail: (...a: unknown[]) => sendEmailMock(...a), SEND_CONCURRENCY: 8, SEND_TIMEOUT_MS: 20_000 }));

const fetchMock = vi.fn();
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: (...a: unknown[]) => fetchMock(...a) } }));

import { rolesForMember, buildAssignmentEmail, sendAssignmentEmails, sendAssignmentEmailsBatch, getAllowlist, isEmailAllowed } from "../assignmentEmail";

describe("getAllowlist default", () => {
  afterEach(() => { delete process.env.EMAIL_ALLOWLIST; });

  it("defaults to the whole team ('*') when EMAIL_ALLOWLIST is unset", () => {
    delete process.env.EMAIL_ALLOWLIST;
    expect(getAllowlist()).toEqual(["*"]);
    expect(isEmailAllowed("anyone@team.com")).toBe(true);
  });

  it("narrows delivery when EMAIL_ALLOWLIST lists addresses", () => {
    process.env.EMAIL_ALLOWLIST = "frank@x.com";
    expect(isEmailAllowed("frank@x.com")).toBe(true);
    expect(isEmailAllowed("gali@x.com")).toBe(false);
  });
});

const body = {
  leads: ["m1"], bgvs: ["m2"], chorus: [],
  instruments: [{ instrument: "Guitarra", personId: "m1" }], foh: [],
};

describe("rolesForMember", () => {
  it("lists every role a member holds in the service", () => {
    expect(rolesForMember("m1", body)).toEqual(["Líder", "Guitarra"]);
    expect(rolesForMember("m2", body)).toEqual(["BGV"]);
    expect(rolesForMember("zzz", body)).toEqual([]);
  });
});

describe("buildAssignmentEmail", () => {
  it("builds a Spanish subject and body with an absolute link", () => {
    process.env.NEXTAUTH_URL = "https://example.com";
    const e = buildAssignmentEmail({ name: "Frank", roles: ["Líder"], type: "sunday_role", date: "2026-07-05" });
    expect(e.subject).toContain("Domingo");
    expect(e.html).toContain("Frank");
    expect(e.html).toContain("Líder");
    expect(e.html).toContain('href="https://example.com/me"');
    delete process.env.NEXTAUTH_URL;
  });

  it("escapes HTML in interpolated name/roles", () => {
    const e = buildAssignmentEmail({ name: "A & B", roles: ["<x>"], type: "saturday_role", date: "2026-07-11" });
    expect(e.html).toContain("A &amp; B");
    expect(e.html).toContain("&lt;x&gt;");
    expect(e.html).not.toContain("<x>");
  });

  it("falls back to VERCEL_PROJECT_PRODUCTION_URL (https) when NEXTAUTH_URL is unset", () => {
    delete process.env.NEXTAUTH_URL;
    process.env.VERCEL_PROJECT_PRODUCTION_URL = "owt.example.app";
    const e = buildAssignmentEmail({ name: "Frank", roles: ["Líder"], type: "sunday_role", date: "2026-07-05" });
    expect(e.html).toContain('href="https://owt.example.app/me"');
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
  });

  it("ignores a localhost NEXTAUTH_URL in favor of the Vercel production URL", () => {
    process.env.NEXTAUTH_URL = "http://localhost:3000";
    process.env.VERCEL_PROJECT_PRODUCTION_URL = "owt.example.app";
    const e = buildAssignmentEmail({ name: "Frank", roles: ["Líder"], type: "sunday_role", date: "2026-07-05" });
    expect(e.html).toContain('href="https://owt.example.app/me"');
    delete process.env.NEXTAUTH_URL;
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
  });
});

describe("buildAssignmentEmail — a special names itself", () => {
  it("puts the special's name and time in the subject and the body", () => {
    const e = buildAssignmentEmail({
      name: "Ramón", roles: ["Keys"], type: "special_role", date: "2026-10-03",
      serviceName: "CAMP - Set 2", serviceTime: "09:00",
    });
    expect(e.subject).toBe("Asignación — Sábado 3 oct · CAMP - Set 2 · 09:00");
    expect(e.html).toContain("Sábado 3 oct · CAMP - Set 2 · 09:00");
    expect(e.subject).not.toContain("Servicio especial");
  });

  it("escapes an admin-typed name", () => {
    const e = buildAssignmentEmail({ name: "Ramón", roles: ["Keys"], type: "special_role", date: "2026-10-03", serviceName: "<i>Set</i>" });
    expect(e.html).toContain("&lt;i&gt;Set&lt;/i&gt;");
    expect(e.html).not.toContain("<i>Set</i>");
  });

  it("keeps a weekend service's label as it was", () => {
    expect(buildAssignmentEmail({ name: "Anel", roles: ["Líder"], type: "sunday_role", date: "2026-07-05" }).subject)
      .toBe("Asignación — Domingo 5 jul");
  });
});

describe("sendAssignmentEmails gating", () => {
  beforeEach(() => { sendEmailMock.mockReset(); fetchMock.mockReset(); process.env.EMAIL_ALLOWLIST = "frank@x.com"; });
  afterEach(() => { delete process.env.EMAIL_ALLOWLIST; });

  it("emails an allowlisted recipient", async () => {
    fetchMock.mockResolvedValue([{ _id: "m1", member_name: "Frank", email: "frank@x.com" }]);
    sendEmailMock.mockResolvedValue({ ok: true });
    await sendAssignmentEmails(["m1"], { type: "sunday_role", date: "2026-07-05", body });
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(sendEmailMock.mock.calls[0][0].to).toBe("frank@x.com");
  });

  it("does NOT email a non-allowlisted recipient", async () => {
    fetchMock.mockResolvedValue([{ _id: "m2", member_name: "Gali", email: "gali@x.com" }]);
    await sendAssignmentEmails(["m2"], { type: "sunday_role", date: "2026-07-05", body });
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("skips members with no email", async () => {
    fetchMock.mockResolvedValue([{ _id: "m1", member_name: "Frank" }]);
    await sendAssignmentEmails(["m1"], { type: "sunday_role", date: "2026-07-05", body });
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("sends ONE email listing all roles for a member in multiple sections", async () => {
    // m1 is both Líder and Guitarra in `body`.
    fetchMock.mockResolvedValue([{ _id: "m1", member_name: "Frank", email: "frank@x.com" }]);
    sendEmailMock.mockResolvedValue({ ok: true });
    await sendAssignmentEmails(["m1"], { type: "sunday_role", date: "2026-07-05", body });
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const html = sendEmailMock.mock.calls[0][0].html as string;
    expect(html).toContain("Líder, Guitarra");
  });

  it("skips a member who opted out of email (notifPrefs.email false)", async () => {
    fetchMock.mockResolvedValue([{ _id: "m1", member_name: "Frank", email: "frank@x.com", notifPrefs: { email: false } }]);
    await sendAssignmentEmails(["m1"], { type: "sunday_role", date: "2026-07-05", body });
    expect(sendEmailMock).not.toHaveBeenCalled();
  });
});

describe("sendAssignmentEmailsBatch", () => {
  beforeEach(() => { sendEmailMock.mockReset(); fetchMock.mockReset(); process.env.EMAIL_ALLOWLIST = "frank@x.com"; });
  afterEach(() => { delete process.env.EMAIL_ALLOWLIST; });

  const svcA = { type: "sunday_role" as const, date: "2026-07-05", body: { leads: ["m1"], bgvs: ["m2"] } };
  const svcB = { type: "saturday_role" as const, date: "2026-07-11", body: { bgvs: ["m1"], instruments: [{ instrument: "Batería", personId: "m1" }] } };

  it("sends ONE email per member covering all their services", async () => {
    fetchMock.mockResolvedValue([{ _id: "m1", member_name: "Frank", email: "frank@x.com" }]);
    sendEmailMock.mockResolvedValue({ ok: true });
    await sendAssignmentEmailsBatch([svcA, svcB]);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const call = sendEmailMock.mock.calls[0][0];
    expect(call.to).toBe("frank@x.com");
    expect(call.subject).toContain("2 servicios");
    expect(call.html).toContain("Líder");          // from svcA
    expect(call.html).toContain("BGV, Batería");    // combined roles from svcB
  });

  it("uses the single-service template when a member has only one service", async () => {
    fetchMock.mockResolvedValue([{ _id: "m2", member_name: "Gali", email: "frank@x.com" }]);
    sendEmailMock.mockResolvedValue({ ok: true });
    await sendAssignmentEmailsBatch([svcA, svcB]); // m2 only in svcA
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(sendEmailMock.mock.calls[0][0].subject).toContain("Domingo");
  });

  it("still gates on the allowlist", async () => {
    fetchMock.mockResolvedValue([{ _id: "m1", member_name: "Frank", email: "notallowed@x.com" }]);
    await sendAssignmentEmailsBatch([svcA, svcB]);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("emails the whole team when EMAIL_ALLOWLIST is '*'", async () => {
    process.env.EMAIL_ALLOWLIST = "*";
    fetchMock.mockResolvedValue([
      { _id: "m1", member_name: "Frank", email: "frank@x.com" },
      { _id: "m2", member_name: "Gali", email: "gali@y.com" },
    ]);
    sendEmailMock.mockResolvedValue({ ok: true });
    await sendAssignmentEmailsBatch([svcA, svcB]);
    expect(sendEmailMock).toHaveBeenCalledTimes(2);
    const recipients = sendEmailMock.mock.calls.map((c) => c[0].to).sort();
    expect(recipients).toEqual(["frank@x.com", "gali@y.com"]);
  });

  it("skips an opted-out member even when EMAIL_ALLOWLIST is '*'", async () => {
    process.env.EMAIL_ALLOWLIST = "*";
    fetchMock.mockResolvedValue([
      { _id: "m1", member_name: "Frank", email: "frank@x.com", notifPrefs: { email: false } },
      { _id: "m2", member_name: "Gali", email: "gali@y.com" }, // unset → receives
    ]);
    sendEmailMock.mockResolvedValue({ ok: true });
    await sendAssignmentEmailsBatch([svcA, svcB]);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(sendEmailMock.mock.calls[0][0].to).toBe("gali@y.com");
  });
});

describe("sendAssignmentEmailsBatch: a service published after its Sunday reminder", () => {
  beforeEach(() => { sendEmailMock.mockReset(); fetchMock.mockReset(); process.env.EMAIL_ALLOWLIST = "*"; });
  const leadAsk = { line: "Aún no hay canciones para este servicio.", cta: "Escoger canciones →", link: "https://app.test/me/propose/r1" };
  const late = { type: "sunday_role" as const, date: "2026-07-05", body: { leads: ["lead"], bgvs: ["voz"] }, leadAsk };
  const other = { type: "saturday_role" as const, date: "2026-07-04", body: { leads: ["lead"] } };

  it("only the Lead's copy asks for the songs, in the same one email", async () => {
    fetchMock.mockResolvedValue([{ _id: "lead", email: "l@x.com" }, { _id: "voz", email: "v@x.com" }]);
    sendEmailMock.mockResolvedValue({ ok: true });
    await sendAssignmentEmailsBatch([late]);
    expect(sendEmailMock).toHaveBeenCalledTimes(2);
    const html = Object.fromEntries(sendEmailMock.mock.calls.map((c) => [c[0].to, c[0].html as string]));
    expect(html["l@x.com"]).toContain(leadAsk.link);
    expect(html["l@x.com"]).toContain(leadAsk.line);
    expect(html["v@x.com"]).not.toContain("/me/propose/");
  });

  it("an email of several services names which one the ask is about", async () => {
    fetchMock.mockResolvedValue([{ _id: "lead", email: "l@x.com" }]);
    sendEmailMock.mockResolvedValue({ ok: true });
    await sendAssignmentEmailsBatch([other, late]);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const html = sendEmailMock.mock.calls[0][0].html as string;
    expect(html.match(/\/me\/propose\//g)).toHaveLength(1);
    expect(html).toMatch(/Domingo 5 jul<\/strong>: Aún no hay canciones/);
  });
});

describe("sendAssignmentEmailsBatch — same-day specials", () => {
  beforeEach(() => { sendEmailMock.mockReset(); fetchMock.mockReset(); process.env.EMAIL_ALLOWLIST = "*"; });
  afterEach(() => { delete process.env.EMAIL_ALLOWLIST; });

  const set = (serviceName: string, serviceTime: string) => ({
    type: "special_role" as const, date: "2026-10-03", serviceName, serviceTime,
    body: { instruments: [{ instrument: "EG", personId: "m1" }] },
  });

  it("names each set and lists them in clock order, whatever order they were published in", async () => {
    fetchMock.mockResolvedValue([{ _id: "m1", member_name: "Frank", email: "frank@x.com" }]);
    sendEmailMock.mockResolvedValue({ ok: true });
    await sendAssignmentEmailsBatch([set("CAMP - Set 4", "18:30"), set("CAMP - Set 2", "09:00"), set("CAMP - Set 3", "12:30")]);

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const { subject, html } = sendEmailMock.mock.calls[0][0] as { subject: string; html: string };
    expect(subject).toBe("Nuevas asignaciones — 3 servicios");
    const at = (label: string) => html.indexOf(label);
    expect(at("Sábado 3 oct · CAMP - Set 2 · 09:00")).toBeGreaterThan(-1);
    expect(at("Sábado 3 oct · CAMP - Set 3 · 12:30")).toBeGreaterThan(at("CAMP - Set 2"));
    expect(at("Sábado 3 oct · CAMP - Set 4 · 18:30")).toBeGreaterThan(at("CAMP - Set 3"));
    expect(html).not.toContain("Servicio especial");
  });

  it("escapes an admin-typed name in the table", async () => {
    fetchMock.mockResolvedValue([{ _id: "m1", member_name: "Frank", email: "frank@x.com" }]);
    sendEmailMock.mockResolvedValue({ ok: true });
    await sendAssignmentEmailsBatch([set("A & <B>", "09:00"), set("C", "10:00")]);
    const { html } = sendEmailMock.mock.calls[0][0] as { html: string };
    expect(html).toContain("A &amp; &lt;B&gt;");
    expect(html).not.toContain("<B>");
  });
});
