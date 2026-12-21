// AD1 D4's follow-up: the worship admins hear which upcoming seats a deleted account left as «Exmiembro».
import { beforeEach, describe, expect, it, vi } from "vitest";
import { evaluate, parse } from "groq-js";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: vi.fn() }));
const h = vi.hoisted(() => ({ fetch: vi.fn(), sendPush: vi.fn() }));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: h.fetch } }));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: vi.fn() }, writeClient: {} }));
vi.mock("../push", () => ({ sendPush: h.sendPush }));

import { DELETED_SEATS_QUERY, deletedSeatsPush, notifyAdminsOfDeletedSeats } from "../deletedSeatsNotify";
import { ADMIN_RECIPIENTS_QUERY } from "../proposalNotifyQueries";

const DOCS = [
  { _id: "r-past", _type: "sunday_role", week: "2026-12-06", Lead: [{ _ref: "gone" }] },
  { _id: "r-next", _type: "sunday_role", week: "2027-01-03", BGVs: [{ _ref: "gone" }] },
  { _id: "r-draft", _type: "saturday_role", week: "2027-01-09", published: false, Chorus: [{ _ref: "gone" }] },
  { _id: "r-sp", _type: "special_role", date: "2027-01-15", instruments: [{ person: { _ref: "gone" } }] },
  { _id: "r-other", _type: "sunday_role", week: "2027-01-10", Lead: [{ _ref: "anel" }] },
];

describe("deletedSeatsPush", () => {
  it("lists only upcoming published days the person held, and never names them", async () => {
    const rows = (await (await evaluate(parse(DELETED_SEATS_QUERY), { dataset: DOCS, params: { today: "2026-12-21" } })).get()) as never[];
    const out = deletedSeatsPush(rows, "gone");
    expect(out?.title).toBe("Un lugar quedó libre");
    expect(out?.body).toMatch(/^Alguien borró su cuenta y sus lugares en 2 servicios quedaron como «Exmiembro»: /);
    expect(out?.path).toBe("/admin");
    expect(deletedSeatsPush(rows, "nobody")).toBeNull();
  });
});

describe("notifyAdminsOfDeletedSeats", () => {
  beforeEach(() => {
    h.fetch.mockReset();
    h.sendPush.mockReset();
  });
  it("one push to the admins, under proposals; nothing when no seat; never throws", async () => {
    h.fetch.mockImplementation(async (q: string) => (q === ADMIN_RECIPIENTS_QUERY ? ["admin-1", "gone"] : [{ _id: "r", date: "2027-01-03", members: ["gone"] }]));
    await notifyAdminsOfDeletedSeats("gone");
    expect(h.sendPush).toHaveBeenCalledTimes(1);
    expect(h.sendPush.mock.calls[0][0]).toEqual(["admin-1"]);
    expect(h.sendPush.mock.calls[0][1]).toBe("proposals");
    h.sendPush.mockReset();
    h.fetch.mockImplementation(async (q: string) => (q === ADMIN_RECIPIENTS_QUERY ? ["admin-1"] : []));
    await notifyAdminsOfDeletedSeats("gone");
    expect(h.sendPush).not.toHaveBeenCalled();
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.fetch.mockRejectedValue(new Error("down"));
    await expect(notifyAdminsOfDeletedSeats("gone")).resolves.toBeUndefined();
  });
});
