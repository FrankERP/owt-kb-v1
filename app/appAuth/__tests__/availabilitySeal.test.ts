// A-M5 spec D3, A5: the sealed waiver and the applied-row id. The seal hides member ids in break keys from
// the wire; it opens only under the same key, untampered, and within the size cap.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { MAX_SEAL_CHARS, appliedId, openWaive, sealWaive } from "../availabilitySeal";

const KEY = new TextEncoder().encode("seal-test-key-".repeat(4));
const OTHER = new TextEncoder().encode("other-test-key-".repeat(4));
const PAYLOAD = { roleId: "role-1", rev: "rev-1", person: "A".repeat(22), keys: ["s:{\"members\":[\"m-1\"]}", "m:cap|m-1|2026-12|n"] };

describe("sealWaive / openWaive", () => {
  it("round-trips, and two seals of the same payload differ (fresh nonce)", () => {
    const a = sealWaive(KEY, PAYLOAD)!;
    const b = sealWaive(KEY, PAYLOAD)!;
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(a).not.toContain("m-1");
    expect(openWaive(KEY, a)).toEqual(PAYLOAD);
    expect(openWaive(KEY, b)).toEqual(PAYLOAD);
  });

  it("refuses a tampered byte anywhere (nonce, body, tag)", () => {
    const sealed = sealWaive(KEY, PAYLOAD)!;
    const raw = Buffer.from(sealed, "base64url");
    for (const at of [0, 15, raw.length - 1]) {
      const bad = Buffer.from(raw);
      bad[at] ^= 0x01;
      expect(openWaive(KEY, bad.toString("base64url"))).toBeNull();
    }
  });

  it("refuses another key, junk, empty and over-size strings", () => {
    const sealed = sealWaive(KEY, PAYLOAD)!;
    expect(openWaive(OTHER, sealed)).toBeNull();
    expect(openWaive(KEY, "")).toBeNull();
    expect(openWaive(KEY, "not base64!")).toBeNull();
    expect(openWaive(KEY, "abc")).toBeNull();
    expect(openWaive(KEY, "A".repeat(MAX_SEAL_CHARS + 1))).toBeNull();
  });

  it("the payload binds the role and its revision: the door compares them with the body", () => {
    const opened = openWaive(KEY, sealWaive(KEY, { ...PAYLOAD, roleId: "role-2", rev: "rev-9" })!)!;
    expect(opened.roleId).toBe("role-2");
    expect(opened.rev).toBe("rev-9");
  });

  it("answers null when the seal would exceed the cap (the option is not offered)", () => {
    const keys = Array.from({ length: 40 }, (_, i) => `i:${"x".repeat(300)}|${i}`);
    expect(sealWaive(KEY, { ...PAYLOAD, keys })).toBeNull();
    // 32 break keys of ~130 bytes fit with room.
    const fits = Array.from({ length: 32 }, (_, i) => `m:cap|member-${"x".repeat(100)}|2026-12|${i}`);
    const sealed = sealWaive(KEY, { ...PAYLOAD, keys: fits });
    expect(sealed).not.toBeNull();
    expect(sealed!.length).toBeLessThanOrEqual(MAX_SEAL_CHARS);
  });

  it("refuses a payload of the wrong shape even under the right key", () => {
    expect(openWaive(KEY, sealWaive(KEY, { ...PAYLOAD, keys: [] })!)).toBeNull();
  });
});

describe("appliedId", () => {
  it("is stable, 16 chars, per key, and leaks nothing of the record id", () => {
    const id = appliedId(KEY, "availabilityConflict.abc");
    expect(id).toBe(appliedId(KEY, "availabilityConflict.abc"));
    expect(id).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(id).not.toBe(appliedId(OTHER, "availabilityConflict.abc"));
    expect(id).not.toBe(appliedId(KEY, "availabilityConflict.abd"));
  });
});
