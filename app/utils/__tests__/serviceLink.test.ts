// A service's one address: what a push carries, what a card copies and what a calendar row links to
// are the same string, and `?service=` never names a draft.
import { describe, expect, it } from "vitest";
import { calendarDayPath, entryPath, isPlainPress, parseServiceParam, servicePath } from "../serviceLink";
import { NO_NAMES } from "../changeWords";
import { setlistChangePushPayload } from "../outboxFlushPush";
import { SERVICE_DAY_QUERY } from "../serviceLinkRead";
import { vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: vi.fn() } }));
vi.mock("../push", () => ({ sendPush: vi.fn() }));

const jovenes = { id: "ministryEvent.abc123", audience: "", arrival: null, place: null, seats: [], program: [], notes: null };

describe("entryPath", () => {
  it("names a worship service by its document, a weekend or a special, as its push does", () => {
    expect(entryPath({ date: "2026-12-27", serviceId: "role-1" })).toBe("/?service=role-1");
    expect(entryPath({ date: "2026-12-27", roleId: "sp-1" })).toBe("/?service=sp-1");
    const line = { kind: "setlistChanged" as const, serviceDate: "2026-12-27", roleType: "sunday_role", before: [], after: [] };
    expect(setlistChangePushPayload(line, "role-1", NO_NAMES).path).toBe(servicePath("role-1"));
  });
  it("names a Kids Sunday by its day and a Jóvenes meeting by its page", () => {
    expect(entryPath({ date: "2026-12-27", kids: { seats: [] } })).toBe("/kids?d=2026-12-27");
    expect(entryPath({ date: "2026-12-26", jovenes })).toBe("/jovenes/reunion/abc123");
  });
  it("falls back to the day when there is no page to open", () => {
    expect(entryPath({ date: "2026-12-26", jovenes: { ...jovenes, partLinks: false } })).toBe("/schedule?d=2026-12-26");
    expect(entryPath({ date: "2026-12-26" })).toBe("/schedule?d=2026-12-26");
    expect(calendarDayPath("2026-12-26", "a b")).toBe("/schedule?d=2026-12-26&s=a%20b");
  });
});

describe("parseServiceParam", () => {
  it.each(["role-1", "sunday_role.2026", "dfWE0k4hdnntg7fMl5OwYZ"])("takes %s", (id) => expect(parseServiceParam(id)).toBe(id));
  it.each([undefined, "", ["a", "b"], "drafts.role-1", "versions.r1.role-1", "a b", '"] | *', "x".repeat(200)])("refuses %s", (raw) =>
    expect(parseServiceParam(raw)).toBeNull(),
  );
  it("the read behind it answers for published services only", () => {
    expect(SERVICE_DAY_QUERY).toContain("published != false");
  });
});

describe("isPlainPress", () => {
  const press = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
  it("is the primary button alone", () => {
    expect(isPlainPress(press)).toBe(true);
    expect(isPlainPress({ ...press, button: 1 })).toBe(false);
    for (const key of ["metaKey", "ctrlKey", "shiftKey", "altKey"] as const) expect(isPlainPress({ ...press, [key]: true })).toBe(false);
  });
});
