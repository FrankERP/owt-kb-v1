// The password door of `auth.ts`: what it hands to the two limits (`signInLimit.ts`, whose own tests own the
// counting) and what the sign-in page hears back (ADR-0108).
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const h = vi.hoisted(() => ({ fetch: vi.fn(), checkSignIn: vi.fn(), isMemberActive: vi.fn() }));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: (...a: unknown[]) => h.fetch(...a) }, writeClient: {} }));
vi.mock("@/app/utils/memberAccess", () => ({ isMemberActive: h.isMemberActive, getMemberAccess: vi.fn(), fetchMemberAccessFresh: vi.fn() }));
vi.mock("@/app/utils/signInLimit", () => ({ checkSignIn: h.checkSignIn }));

type Authorize = (credentials: unknown, req: unknown) => Promise<{ id: string; email: string } | null>;
const HEADERS = { "x-vercel-forwarded-for": "203.0.113.7" };
async function authorize(credentials: unknown) {
  const { authOptions } = await import("@/auth");
  const door = authOptions.providers.find((p) => p.id === "credentials") as unknown as { options: { authorize: Authorize } };
  return door.options.authorize(credentials, { headers: HEADERS });
}
const GIVEN = { email: "anel@example.com", password: "secret-1" };

beforeEach(() => {
  h.fetch.mockReset().mockResolvedValue({ _id: "m-1", member_name: "Anel", role: "member", passwordHash: "h" });
  h.checkSignIn.mockReset().mockResolvedValue({ ok: true });
  h.isMemberActive.mockReset().mockResolvedValue(true);
});

describe("authorize", () => {
  it("signs in through both limits, with the request's own headers", async () => {
    expect(await authorize(GIVEN)).toMatchObject({ id: "m-1", email: "anel@example.com", sanityId: "m-1" });
    expect(h.checkSignIn).toHaveBeenCalledWith({ _id: "m-1", passwordHash: "h" }, { ...GIVEN, headers: HEADERS });
  });

  it("an email nobody has, and an account with no password, go through the limits too", async () => {
    h.checkSignIn.mockResolvedValue({ ok: false, reason: "wrong" });
    for (const stored of [null, { _id: "m-2", member_name: "Beto", passwordHash: null }]) {
      h.fetch.mockResolvedValue(stored);
      expect(await authorize(GIVEN)).toBeNull();
      expect(h.checkSignIn).toHaveBeenLastCalledWith(null, { ...GIVEN, headers: HEADERS });
    }
    expect(h.checkSignIn).toHaveBeenCalledTimes(2);
  });

  it("tells the page which limit it was", async () => {
    for (const [reason, name] of [["too_many", "TooManyAttempts"], ["too_many_network", "TooManyFromNetwork"], ["unavailable", "Unavailable"]]) {
      h.checkSignIn.mockResolvedValue({ ok: false, reason });
      await expect(authorize(GIVEN)).rejects.toThrow(new Error(name));
    }
  });

  it("refuses anything that is not two strings before reading", async () => {
    for (const bad of [undefined, {}, { email: "a@example.com" }, { email: ["a"], password: "x" }, { email: "a@example.com", password: { x: 1 } }]) {
      expect(await authorize(bad)).toBeNull();
    }
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.checkSignIn).not.toHaveBeenCalled();
  });

  it("a disabled account stays out with the right password", async () => {
    h.isMemberActive.mockResolvedValue(false);
    expect(await authorize(GIVEN)).toBeNull();
  });
});
