// Is a new password in a known leak? (ADR-0109). No test here reaches the network.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkLeakedPassword, suffixIsListed } from "../leakedPassword";

const PASSWORD = "correct horse battery";
const SHA1 = createHash("sha1").update(PASSWORD).digest("hex").toUpperCase();
const [PREFIX, SUFFIX] = [SHA1.slice(0, 5), SHA1.slice(5)];
const OTHER = "0018A45C4D1DEF81644B54AB7F969B88D65";

const fetchMock = vi.fn();
let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("checkLeakedPassword", () => {
  it("sends only the first five characters of the hash, padded, and matches the rest here", async () => {
    fetchMock.mockResolvedValue(new Response(`${OTHER}:3\r\n${SUFFIX}:42\r\n`));
    expect(await checkLeakedPassword(PASSWORD)).toBe("leaked");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://api.pwnedpasswords.com/range/${PREFIX}`);
    expect(init.headers).toEqual({ "Add-Padding": "true" });
    const sent = JSON.stringify([url, init]);
    for (const secret of [PASSWORD, SHA1, SUFFIX]) expect(sent).not.toContain(secret);
  });

  it("clears a password that is not listed, or listed only as padding", async () => {
    fetchMock.mockResolvedValue(new Response(`${OTHER}:3\r\n${SUFFIX}:0`));
    expect(await checkLeakedPassword(PASSWORD)).toBe("clear");
    expect(warn).not.toHaveBeenCalled();
  });

  it("answers «unknown» when the service fails or is late, saying nothing about the password", async () => {
    fetchMock.mockRejectedValueOnce(new Error(`timeout ${PREFIX}`)).mockResolvedValueOnce(new Response("", { status: 503 }));
    expect(await checkLeakedPassword(PASSWORD)).toBe("unknown");
    expect(await checkLeakedPassword(PASSWORD)).toBe("unknown");
    expect(warn.mock.calls).toEqual(Array(2).fill(["[password] leak check did not answer; accepted without it"]));
  });
});

describe("suffixIsListed", () => {
  it("compares whole suffixes, in any case and line ending", () => {
    expect(suffixIsListed(`${SUFFIX.toLowerCase()}:1`, SUFFIX)).toBe(true);
    expect(suffixIsListed(`${SUFFIX}0:1`, SUFFIX)).toBe(false);
    expect(suffixIsListed("", SUFFIX)).toBe(false);
  });
});
