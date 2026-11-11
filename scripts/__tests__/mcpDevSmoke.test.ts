// scripts/__tests__/mcpDevSmoke.test.ts
//
// TDD for scripts/mcp-dev-smoke.mjs (P0 plan step 11a, controller ruling R24;
// the `--reads` pass added at P1 plan step 8): the dev-smoke client's pure
// helpers — base-URL validation (including the production refusal), PKCE,
// authorize-URL building, form encoding, SSE-frame parsing, token redaction,
// unverified JWT decoding, the tools/list check (per-tool annotations since
// P3 step 12), the `--reads` pass' arguments/detail/summary helpers, and the
// DV1 guard (P3-R25: structural, not just lexical): the one `tools/call`
// builder can never name a write tool, AND the one function that actually
// sends anything to `/api/mcp` refuses a write's name too, before any
// `fetch` — a body built any other way is caught there. None of this
// touches the network (the sender's own test stubs `fetch`); the live
// handshake against dev is Frank's own run (see the task-11a report for the
// exact commands and their output).
//
// Several groups cross-check the script's duplicated logic against the real
// server modules it talks to, so a drift in either fails here instead of
// silently producing a client that can no longer complete the handshake.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SignJWT } from "jose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stripComments } from "../lib/strip-comments.mjs";

import { BYPASS_HEADER as SERVER_BYPASS_HEADER } from "@/e2e/service-readiness/lib/bypass";
import { LOCAL_ORIGIN, MIN_SECRET_BYTES, PREVIEW_ORIGIN, PRODUCTION_ORIGIN, resourceFor } from "@/app/mcp/oauth/origin";
import { isLoopbackRedirectUri } from "@/app/mcp/oauth/redirects";
import { isValidCodeChallenge, isValidCodeVerifier, s256Challenge } from "@/app/mcp/oauth/pkce";
import { signAccessToken, signClientId } from "@/app/mcp/oauth/tokens";
import { validateAuthorizeRequest } from "@/app/mcp/oauth/authorizeRequest";

import {
  ADMIN_READ_TOOL_NAMES,
  ADMIN_TIER_TOOL_NAMES,
  ADMIN_TIER_TOOL_NAMES_NO_APPS,
  SUPER_ADMIN_ONLY_TOOL_NAMES,
  BYPASS_HEADER,
  buildAuthorizeUrl,
  CALLABLE_TOOLS,
  bypassHeaderFor,
  checkPingRegistered,
  checkToolList,
  codeChallengeFromVerifier,
  createMcpRequest,
  decodeJwtPayloadUnsafe,
  DEFAULT_BASE,
  EXPECTED_TOOLS,
  expectedAnnotations,
  failureGrantLines,
  formEncode,
  formatReadCheckLine,
  generateCodeVerifier,
  generateState,
  grantPointerLines,
  isAmbiguousServiceRefusal,
  LOCAL_BASE,
  parseArgs,
  parseSseMessages,
  PRODUCTION_BASE,
  READ_ONLY_ANNOTATIONS,
  READ_TOOL_NAMES,
  readCheckArguments,
  readCheckDetail,
  redact,
  redirectUriFor,
  resolveBase,
  rpc,
  serviceIdFromListResult,
  SmokeError,
  songIdFromSearchResult,
  summarizeReadChecks,
  toolCallRequest,
  TOOLS_CALL_METHOD,
  WRITE_ANNOTATIONS,
  WRITE_TOOL_NAMES,
  MONTH_TOOL_NAMES,
  EDITOR_TOOL_NAMES,
  SERVICE_EDITOR_TOOL_NAMES,
  SERVICE_DELETE_TOOL_NAMES,
  SERVICE_MESSAGE_TOOL_NAMES,
  KIDS_TOOL_NAMES,
  KIDS_WRITE_NAMES,
  PROPOSAL_REVIEW_TOOL_NAMES,
  PROPOSAL_REVIEW_WRITE_NAMES,
  SONG_TOOL_NAMES,
  MEMBER_TOOL_NAMES,
  MEMBER_WRITE_NAMES,
  RULE_TOOL_NAMES,
  RULE_WRITE_NAMES,
  SONG_WRITE_NAMES,
  SOLVE_MONTH_ANNOTATIONS,
  APP_ONLY_TOOL_NAMES,
  BOUNDARY_PROBE_TOOL,
  checkBoundaryProbe,
  EXPECT_TIERS,
  EXPECTED_TOOLS_NO_APPS,
  expectedToolsForTier,
  isBoundaryProbe,
  READ_TIER_TOOL_NAMES,
} from "../mcp-dev-smoke.mjs";

const KEY = new TextEncoder().encode("a".repeat(MIN_SECRET_BYTES));

describe("resolveBase", () => {
  it("defaults to the dev origin and needs the bypass secret", () => {
    expect(resolveBase(undefined)).toEqual({ ok: true, origin: DEFAULT_BASE, needsBypass: true });
    expect(resolveBase("")).toEqual({ ok: true, origin: DEFAULT_BASE, needsBypass: true });
    expect(DEFAULT_BASE).toBe(PREVIEW_ORIGIN);
  });

  it("accepts an explicit dev origin, trailing slash included", () => {
    expect(resolveBase(DEFAULT_BASE)).toEqual({ ok: true, origin: DEFAULT_BASE, needsBypass: true });
    expect(resolveBase(`${DEFAULT_BASE}/`)).toEqual({ ok: true, origin: DEFAULT_BASE, needsBypass: true });
  });

  it("accepts the local origin and needs no bypass secret", () => {
    expect(resolveBase(LOCAL_BASE)).toEqual({ ok: true, origin: LOCAL_BASE, needsBypass: false });
    expect(LOCAL_BASE).toBe(LOCAL_ORIGIN);
  });

  it("refuses production by name, with a message naming why — and makes no network call to do it", () => {
    expect(PRODUCTION_BASE).toBe(PRODUCTION_ORIGIN);
    const result = resolveBase(PRODUCTION_BASE);
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/production/i);
    expect(result.message).toMatch(/claude\.ai/i);
  });

  it("refuses any other base", () => {
    for (const other of ["https://example.com", "https://owt-backstage-abc123.vercel.app", "http://127.0.0.1:3000"]) {
      const result = resolveBase(other);
      expect(result.ok).toBe(false);
      expect(result.message).toMatch(/not allowed/i);
    }
  });

  it("refuses an unparseable URL", () => {
    const result = resolveBase("not a url");
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/not a valid URL/i);
  });
});

describe("parseArgs", () => {
  it("defaults: no base override, open/refresh on, await-revocation and reads off", () => {
    expect(parseArgs([])).toEqual({
      base: null,
      open: true,
      refresh: true,
      awaitRevocation: false,
      reads: false,
      expectTier: "full",
    });
  });

  it("parses --base, --no-open, --no-refresh, --await-revocation, --reads together", () => {
    expect(
      parseArgs(["--base", "http://localhost:3000", "--no-open", "--no-refresh", "--await-revocation", "--reads"]),
    ).toEqual({
      base: "http://localhost:3000",
      open: false,
      refresh: false,
      awaitRevocation: true,
      reads: true,
      expectTier: "full",
    });
  });

  it("parses --expect-tier full|admin (ADR-0083 addendum) and refuses anything else; read points to admin", () => {
    expect(EXPECT_TIERS).toEqual(["full", "admin"]);
    expect(parseArgs(["--expect-tier", "admin"]).expectTier).toBe("admin");
    expect(parseArgs(["--expect-tier", "full", "--reads"]).expectTier).toBe("full");
    expect(() => parseArgs(["--expect-tier", "read"])).toThrow(/--expect-tier read is now --expect-tier admin/);
    for (const bad of [[], ["ADMIN"], ["adminRead"], ["--reads"]]) {
      expect(() => parseArgs(["--expect-tier", ...bad]), JSON.stringify(bad)).toThrow(/--expect-tier/);
    }
  });

  it("rejects --base with no value", () => {
    expect(() => parseArgs(["--base"])).toThrow(/needs a value/);
    expect(() => parseArgs(["--base", "--no-open"])).toThrow(/needs a value/);
  });

  it("rejects an unrecognized argument", () => {
    expect(() => parseArgs(["--bogus"])).toThrow(/Unrecognized argument/);
  });
});

describe("PKCE — generateCodeVerifier / codeChallengeFromVerifier", () => {
  it("generates a verifier the server's own validator accepts", () => {
    const verifier = generateCodeVerifier();
    expect(isValidCodeVerifier(verifier)).toBe(true);
  });

  it("two verifiers in a row differ", () => {
    expect(generateCodeVerifier()).not.toBe(generateCodeVerifier());
  });

  it("matches the RFC 7636 Appendix B worked example", () => {
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    expect(codeChallengeFromVerifier(verifier)).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });

  it("produces exactly what the server's own s256Challenge produces, for a generated verifier", () => {
    const verifier = generateCodeVerifier();
    const challenge = codeChallengeFromVerifier(verifier);
    expect(challenge).toBe(s256Challenge(verifier));
    expect(isValidCodeChallenge(challenge)).toBe(true);
  });
});

describe("generateState", () => {
  it("is a non-empty string and two calls differ", () => {
    const a = generateState();
    const b = generateState();
    expect(typeof a).toBe("string");
    expect(a.length).toBeGreaterThan(0);
    expect(a).not.toBe(b);
  });
});

describe("redirectUriFor", () => {
  it("builds a canonical RFC 8252 loopback URI the server's own validator accepts", () => {
    const uri = redirectUriFor(54321);
    expect(uri).toBe("http://127.0.0.1:54321/callback");
    expect(isLoopbackRedirectUri(uri)).toBe(true);
  });
});

describe("buildAuthorizeUrl", () => {
  it("carries every parameter the server's authorize validator requires", () => {
    const url = buildAuthorizeUrl({
      authorizationEndpoint: `${PREVIEW_ORIGIN}/oauth/authorize`,
      clientId: "client-token",
      redirectUri: "http://127.0.0.1:1234/callback",
      codeChallenge: "c".repeat(43),
      state: "the-state",
      resource: resourceFor(PREVIEW_ORIGIN),
    });
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe(`${PREVIEW_ORIGIN}/oauth/authorize`);
    expect(parsed.searchParams.get("response_type")).toBe("code");
    expect(parsed.searchParams.get("client_id")).toBe("client-token");
    expect(parsed.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:1234/callback");
    expect(parsed.searchParams.get("code_challenge")).toBe("c".repeat(43));
    expect(parsed.searchParams.get("code_challenge_method")).toBe("S256");
    expect(parsed.searchParams.get("state")).toBe("the-state");
    expect(parsed.searchParams.get("resource")).toBe(resourceFor(PREVIEW_ORIGIN));
    // Every SINGLE_VALUED_PARAM appears exactly once.
    for (const name of ["response_type", "client_id", "redirect_uri", "state", "code_challenge", "code_challenge_method"]) {
      expect(parsed.searchParams.getAll(name)).toHaveLength(1);
    }
  });

  it("round-trips through the real server-side validator (render, not an error)", async () => {
    const redirectUri = redirectUriFor(48213);
    const clientId = await signClientId({ key: KEY, origin: PREVIEW_ORIGIN, redirectUris: [redirectUri] });
    const verifier = generateCodeVerifier();
    const challenge = codeChallengeFromVerifier(verifier);
    const state = generateState();
    const url = buildAuthorizeUrl({
      authorizationEndpoint: `${PREVIEW_ORIGIN}/oauth/authorize`,
      clientId,
      redirectUri,
      codeChallenge: challenge,
      state,
      resource: resourceFor(PREVIEW_ORIGIN),
    });
    const validation = await validateAuthorizeRequest(new URL(url).searchParams, { origin: PREVIEW_ORIGIN, key: KEY });
    expect(validation.kind).toBe("render");
    if (validation.kind === "render") {
      expect(validation.request.clientId).toBe(clientId);
      expect(validation.request.redirectUri).toBe(redirectUri);
      expect(validation.request.codeChallenge).toBe(challenge);
      expect(validation.request.state).toBe(state);
      expect(validation.request.resource).toBe(resourceFor(PREVIEW_ORIGIN));
    }
  });
});

describe("bypassHeaderFor", () => {
  it("agrees with the header name e2e/service-readiness/lib/bypass.ts sends", () => {
    expect(BYPASS_HEADER).toBe(SERVER_BYPASS_HEADER);
    expect(BYPASS_HEADER).toBe("x-vercel-protection-bypass");
  });

  it("returns the header only when a secret is given", () => {
    expect(bypassHeaderFor("s3cr3t")).toEqual({ "x-vercel-protection-bypass": "s3cr3t" });
    expect(bypassHeaderFor(null)).toEqual({});
    expect(bypassHeaderFor("")).toEqual({});
  });
});

describe("formEncode", () => {
  it("encodes fields in order, URL-encoding special characters", () => {
    expect(
      formEncode([
        ["grant_type", "authorization_code"],
        ["code", "a b+c"],
        ["redirect_uri", "http://127.0.0.1:1234/callback"],
      ]),
    ).toBe("grant_type=authorization_code&code=a+b%2Bc&redirect_uri=http%3A%2F%2F127.0.0.1%3A1234%2Fcallback");
  });

  it("omits null/undefined values", () => {
    expect(
      formEncode([
        ["a", "1"],
        ["b", null],
        ["c", undefined],
        ["d", "2"],
      ]),
    ).toBe("a=1&d=2");
  });
});

describe("parseSseMessages", () => {
  it("parses a single SSE-framed JSON-RPC message", () => {
    const text = 'event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}\n\n';
    expect(parseSseMessages(text)).toEqual([{ jsonrpc: "2.0", id: 1, result: { ok: true } }]);
  });

  it("parses multiple events and ignores blank ones", () => {
    const text = 'data: {"a":1}\n\n\n\ndata: {"a":2}\n\n';
    expect(parseSseMessages(text)).toEqual([{ a: 1 }, { a: 2 }]);
  });

  it("returns an empty array for text with no data: line", () => {
    expect(parseSseMessages("event: message\n\n")).toEqual([]);
    expect(parseSseMessages("")).toEqual([]);
  });
});

describe("redact", () => {
  it("keeps an 8-char prefix and the length, never the rest", () => {
    const token = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIx.abc";
    const result = redact(token);
    expect(result.startsWith(token.slice(0, 8))).toBe(true);
    expect(result).toContain(`${token.length} chars`);
    expect(result).not.toContain(token.slice(9));
  });

  it("handles empty and short strings without throwing", () => {
    expect(redact("")).toBe("(empty)");
    expect(redact("ab")).toBe(`ab… (2 chars)`);
  });

  it("handles non-string input", () => {
    expect(redact(undefined)).toBe("(empty)");
    expect(redact(null)).toBe("(empty)");
  });
});

describe("decodeJwtPayloadUnsafe", () => {
  it("decodes a real access token's payload, grant id included, without a key", async () => {
    const token = await signAccessToken({ key: KEY, origin: PREVIEW_ORIGIN, sub: "member-1", grantId: "mcpOauthGrant.abc" });
    const claims = decodeJwtPayloadUnsafe(token.token);
    expect(claims).toMatchObject({ typ: "at", iss: PREVIEW_ORIGIN, sub: "member-1", grant: "mcpOauthGrant.abc" });
  });

  it("decodes even a token signed with a KEY IT DOES NOT HAVE — it never verifies", async () => {
    const otherKey = new TextEncoder().encode("b".repeat(MIN_SECRET_BYTES));
    const token = await signAccessToken({ key: otherKey, origin: PREVIEW_ORIGIN, sub: "x", grantId: "mcpOauthGrant.y" });
    expect(decodeJwtPayloadUnsafe(token.token)).toMatchObject({ grant: "mcpOauthGrant.y" });
  });

  it("returns null for anything not shaped like a JWT", () => {
    expect(decodeJwtPayloadUnsafe("not-a-jwt")).toBeNull();
    expect(decodeJwtPayloadUnsafe("a.b")).toBeNull();
    expect(decodeJwtPayloadUnsafe("a.b.c.d")).toBeNull();
    expect(decodeJwtPayloadUnsafe(undefined)).toBeNull();
    expect(decodeJwtPayloadUnsafe(null)).toBeNull();
  });

  it("returns null for a middle segment that is not valid base64url JSON", () => {
    expect(decodeJwtPayloadUnsafe("a.not-json-not-even-base64!!!.c")).toBeNull();
  });

  it("returns null when the decoded segment is valid base64url but not a JSON object", async () => {
    const notAnObject = Buffer.from("[1,2,3]", "utf8").toString("base64url");
    expect(decodeJwtPayloadUnsafe(`a.${notAnObject}.c`)).toBeNull();
    const bareString = Buffer.from('"hello"', "utf8").toString("base64url");
    expect(decodeJwtPayloadUnsafe(`a.${bareString}.c`)).toBeNull();
  });
});

describe("grantPointerLines / failureGrantLines", () => {
  const REVOKE = "node --env-file=.env.local scripts/revoke-mcp-grant.mjs";

  it("names a real access token's grant and the exact revoke command", async () => {
    const token = await signAccessToken({ key: KEY, origin: PREVIEW_ORIGIN, sub: "member-1", grantId: "mcpOauthGrant.abc" });
    expect(grantPointerLines(token.token)).toEqual([
      "  grant: mcpOauthGrant.abc",
      `  revoke: ${REVOKE} --id mcpOauthGrant.abc --apply`,
    ]);
  });

  it("is null when no grant id decodes", () => {
    expect(grantPointerLines("not-a-jwt")).toBeNull();
    expect(grantPointerLines(undefined)).toBeNull();
    const noGrant = `a.${Buffer.from(JSON.stringify({ sub: "x" }), "utf8").toString("base64url")}.c`;
    expect(grantPointerLines(noGrant)).toBeNull();
  });

  it("on a failure after the token exchange, prints the grant and its revoke command — the same lines step 9 prints", async () => {
    const token = await signAccessToken({ key: KEY, origin: PREVIEW_ORIGIN, sub: "member-1", grantId: "mcpOauthGrant.abc" });
    const lines = failureGrantLines({ access_token: token.token, refresh_token: "r", expires_in: 604800 });
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/created a grant before failing/);
    expect(lines.slice(1)).toEqual(grantPointerLines(token.token));
    // Never the token itself: only the grant id, which is what the revoke script takes.
    expect(lines.join("\n")).not.toContain(token.token);
  });

  it("points at the dry run when the token carries no decodable grant id", () => {
    expect(failureGrantLines({ access_token: "not-a-jwt" })).toEqual([
      expect.stringMatching(/could not be decoded/),
      `  ${REVOKE}`,
    ]);
  });

  it("prints nothing when no token exchange happened", () => {
    expect(failureGrantLines(null)).toEqual([]);
    expect(failureGrantLines(undefined)).toEqual([]);
    expect(failureGrantLines({})).toEqual([]);
    expect(failureGrantLines({ access_token: "" })).toEqual([]);
  });
});

describe("rpc", () => {
  it("builds a JSON-RPC 2.0 envelope, params omitted when undefined", () => {
    expect(rpc("tools/list")).toEqual({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(rpc("tools/call", { name: "ping" }, 7)).toEqual({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "ping" },
    });
  });
});

describe("checkToolList", () => {
  const readOnly = { readOnlyHint: true, openWorldHint: false };
  const destructive = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };
  /** A tools/list result exactly as the P3 route registers it. */
  const solve = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
  const annotationsOf = (name: string) =>
    name === "solve_month" || name === "save_proposal_edits" || name === "revise_proposal" ? solve : WRITE_TOOL_NAMES.includes(name) || name === "apply_schedule" || ["save_service_edits", "save_service_edits_app", "copy_instruments", "create_service", "delete_services", "delete_services_app", "send_service_message", "edit_service_message", "set_pastor_message", "set_team_message", "save_kids_sundays", "save_kids_pair", "set_kids_absences", "review_setlist_proposal", "save_song_edits", "create_song", "save_member_changes", "create_members", "set_member_access", "save_rule_edits"].includes(name) ? destructive : readOnly;
  const registered = () => EXPECTED_TOOLS.map((name) => ({ name, annotations: annotationsOf(name) }));

  it("pins fifty-four tools: ping, the seven reads, the three admin reads, the four writes, the two month tools, the three proposal-editor tools, the six saved-month editor tools, the three delete tools, the five conversation tools, the five Kids tools, the two proposal-decision tools, the four song tools, the seven people tools, then the two rule tools, in registration order", () => {
    expect(EXPECTED_TOOLS).toEqual([
      "ping",
      "get_service",
      "list_services",
      "search_songs",
      "get_song",
      "get_member_availability",
      "get_participation",
      "list_proposals",
      "get_fairness_ledger",
      "get_solver_rules",
      "get_integrity_queue",
      "unpublish_service",
      "publish_service",
      "swap_assignment",
      "edit_setlist",
      "solve_month",
      "apply_schedule",
      "check_proposal_edits",
      "save_proposal_edits",
      "revise_proposal",
      "check_service_edits",
      "check_service_edits_app",
      "save_service_edits",
      "save_service_edits_app",
      "copy_instruments",
      "create_service",
      "check_service_deletes",
      "delete_services",
      "delete_services_app",
      "get_service_messages",
      "send_service_message",
      "edit_service_message",
      "set_pastor_message",
      "set_team_message",
      "get_kids_month",
      "generate_kids_month",
      "save_kids_sundays",
      "save_kids_pair",
      "set_kids_absences",
      "check_setlist_proposal_review",
      "review_setlist_proposal",
      "check_song_edits",
      "save_song_edits",
      "check_new_song",
      "create_song",
      "list_members",
      "get_member",
      "check_member_changes",
      "save_member_changes",
      "check_new_members",
      "create_members",
      "set_member_access",
      "check_rule_edits",
      "save_rule_edits",
    ]);
    expect(ADMIN_READ_TOOL_NAMES).toEqual(EXPECTED_TOOLS.slice(8, 11));
    expect(WRITE_TOOL_NAMES).toEqual(EXPECTED_TOOLS.slice(11, 15));
    expect(MONTH_TOOL_NAMES).toEqual(EXPECTED_TOOLS.slice(15, 17));
    expect(EDITOR_TOOL_NAMES).toEqual(EXPECTED_TOOLS.slice(17, 20));
    expect(SERVICE_EDITOR_TOOL_NAMES).toEqual(EXPECTED_TOOLS.slice(20, 26));
    expect(SERVICE_DELETE_TOOL_NAMES).toEqual(EXPECTED_TOOLS.slice(26, 29));
    expect(SERVICE_MESSAGE_TOOL_NAMES).toEqual(EXPECTED_TOOLS.slice(29, 34));
    expect(KIDS_TOOL_NAMES).toEqual(EXPECTED_TOOLS.slice(34, 39));
    expect(KIDS_WRITE_NAMES).toEqual(KIDS_TOOL_NAMES.slice(2));
    expect(PROPOSAL_REVIEW_TOOL_NAMES).toEqual(EXPECTED_TOOLS.slice(39, 41));
    expect(PROPOSAL_REVIEW_WRITE_NAMES).toEqual(PROPOSAL_REVIEW_TOOL_NAMES.slice(1));
    expect(SONG_TOOL_NAMES).toEqual(EXPECTED_TOOLS.slice(41, 45));
    expect(SONG_WRITE_NAMES).toEqual([SONG_TOOL_NAMES[1], SONG_TOOL_NAMES[3]]);
    expect(MEMBER_TOOL_NAMES).toEqual(EXPECTED_TOOLS.slice(45, 52));
    expect(MEMBER_WRITE_NAMES).toEqual([MEMBER_TOOL_NAMES[3], MEMBER_TOOL_NAMES[5], MEMBER_TOOL_NAMES[6]]);
    expect(RULE_TOOL_NAMES).toEqual(EXPECTED_TOOLS.slice(52, 54));
    expect(RULE_WRITE_NAMES).toEqual([RULE_TOOL_NAMES[1]]);
  });

  it("per-tool annotations: every read read-only, every write destructive (I14), solve_month and the two editor saves writing only their record", () => {
    expect(READ_ONLY_ANNOTATIONS).toEqual(readOnly);
    expect(WRITE_ANNOTATIONS).toEqual(destructive);
    expect(SOLVE_MONTH_ANNOTATIONS).toEqual(solve);
    for (const name of EXPECTED_TOOLS) {
      expect(expectedAnnotations(name), name).toEqual(annotationsOf(name));
    }
  });

  it("accepts the exact fifty-four names, in order, each with its own annotations", () => {
    expect(checkToolList(registered())).toEqual({ ok: true });
  });

  it("refuses a wrong count or a wrong order — a P1-only deployment (the eight reads) included", () => {
    const tooFew = registered().slice(0, 8);
    expect(checkToolList(tooFew).ok).toBe(false);
    expect(checkToolList([...registered()].reverse()).ok).toBe(false);
  });

  it("refuses a read missing openWorldHint: false (a stale registration)", () => {
    const tools = registered().map((t, i) => (i === 0 ? { ...t, annotations: { readOnlyHint: true } } : t));
    const result = checkToolList(tools);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain(EXPECTED_TOOLS[0]);
  });

  it("refuses a read declared writable", () => {
    const tools = registered().map((t) =>
      t.name === "get_service" ? { ...t, annotations: { readOnlyHint: false, openWorldHint: false } } : t,
    );
    expect(checkToolList(tools).ok).toBe(false);
  });

  it("refuses a write that is not declared destructive, or declared read-only, or declared idempotent", () => {
    for (const name of WRITE_TOOL_NAMES) {
      for (const annotations of [
        { ...destructive, destructiveHint: false },
        { readOnlyHint: false, idempotentHint: false, openWorldHint: false },
        readOnly,
        { ...destructive, idempotentHint: true },
      ]) {
        const tools = registered().map((t) => (t.name === name ? { ...t, annotations } : t));
        const result = checkToolList(tools);
        expect(result.ok, `${name} ${JSON.stringify(annotations)}`).toBe(false);
        if (!result.ok) expect(result.message).toContain(name);
      }
    }
  });

  it("refuses a tool carrying an annotation it does not expect", () => {
    const tools = registered().map((t) => (t.name === "ping" ? { ...t, annotations: { ...readOnly, destructiveHint: true } } : t));
    expect(checkToolList(tools).ok).toBe(false);
  });
});

describe("checkPingRegistered", () => {
  const readOnly = { readOnlyHint: true, openWorldHint: false };

  it("accepts ping alone — a P0-only deployment, what the plain smoke (no --reads) must pass against", () => {
    expect(checkPingRegistered([{ name: "ping", annotations: readOnly }])).toEqual({ ok: true });
  });

  it("accepts ping alongside the full registered set too — order and the other names don't matter", () => {
    const tools = EXPECTED_TOOLS.map((name) => ({ name, annotations: readOnly }));
    expect(checkPingRegistered(tools)).toEqual({ ok: true });
    expect(checkPingRegistered([...tools].reverse())).toEqual({ ok: true });
  });

  it("refuses when ping is missing entirely", () => {
    const result = checkPingRegistered([{ name: "get_service", annotations: readOnly }]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("ping");
  });

  it("refuses a ping missing openWorldHint: false or declared writable", () => {
    expect(checkPingRegistered([{ name: "ping", annotations: { readOnlyHint: true } }]).ok).toBe(false);
    expect(checkPingRegistered([{ name: "ping", annotations: { readOnlyHint: false, openWorldHint: false } }]).ok).toBe(false);
  });
});

describe("toolCallRequest — DV1: the dev smoke never calls a write tool", () => {
  const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../mcp-dev-smoke.mjs");
  const code = stripComments(readFileSync(SCRIPT, "utf8"));

  it("refuses each of the four write tools, the two month tools, the editor tools, the delete tools, the conversation tools, the Kids tools, the proposal-decision tools, the song tools, the people tools and the rule tools by name, in any argument shape", () => {
    expect(WRITE_TOOL_NAMES).toHaveLength(4);
    expect(MONTH_TOOL_NAMES).toHaveLength(2);
    expect(EDITOR_TOOL_NAMES).toHaveLength(3);
    expect(SERVICE_EDITOR_TOOL_NAMES).toHaveLength(6);
    expect(SERVICE_DELETE_TOOL_NAMES).toHaveLength(3);
    expect(SERVICE_MESSAGE_TOOL_NAMES).toHaveLength(5);
    expect(KIDS_TOOL_NAMES).toHaveLength(5);
    expect(PROPOSAL_REVIEW_TOOL_NAMES).toHaveLength(2);
    expect(SONG_TOOL_NAMES).toHaveLength(4);
    expect(MEMBER_TOOL_NAMES).toHaveLength(7);
    expect(RULE_TOOL_NAMES).toHaveLength(2);
    for (const name of [...WRITE_TOOL_NAMES, ...MONTH_TOOL_NAMES, ...EDITOR_TOOL_NAMES, ...SERVICE_EDITOR_TOOL_NAMES, ...SERVICE_DELETE_TOOL_NAMES, ...SERVICE_MESSAGE_TOOL_NAMES, ...KIDS_TOOL_NAMES, ...PROPOSAL_REVIEW_TOOL_NAMES, ...SONG_TOOL_NAMES, ...MEMBER_TOOL_NAMES, ...RULE_TOOL_NAMES]) {
      expect(() => toolCallRequest(name, {}), name).toThrow(/DV1/);
      expect(() => toolCallRequest(name, { serviceId: "role-1", rev: "rev-1" }, 9), name).toThrow(/DV1/);
    }
  });

  it("refuses any name it was not given leave to call — an allowlist, not a deny-list", () => {
    for (const name of ["", "probe", "delete_service", "EDIT_SETLIST", "edit_setlist ", undefined, null]) {
      expect(() => toolCallRequest(name as string, {}), String(name)).toThrow(/refusing/);
    }
  });

  it("builds the JSON-RPC envelope for ping and each read tool", () => {
    expect(CALLABLE_TOOLS).toEqual(["ping", ...READ_TOOL_NAMES, ...ADMIN_READ_TOOL_NAMES]);
    for (const name of CALLABLE_TOOLS) {
      expect(toolCallRequest(name, { month: "2026-10" }, 3)).toEqual({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name, arguments: { month: "2026-10" } },
      });
    }
  });

  it("classifies every registered tool: callable or a write (month and editor tools included), never both, nothing left over", () => {
    const writes = [...WRITE_TOOL_NAMES, ...MONTH_TOOL_NAMES, ...EDITOR_TOOL_NAMES, ...SERVICE_EDITOR_TOOL_NAMES, ...SERVICE_DELETE_TOOL_NAMES, ...SERVICE_MESSAGE_TOOL_NAMES, ...KIDS_TOOL_NAMES, ...PROPOSAL_REVIEW_TOOL_NAMES, ...SONG_TOOL_NAMES, ...MEMBER_TOOL_NAMES, ...RULE_TOOL_NAMES];
    expect(CALLABLE_TOOLS.filter((name) => writes.includes(name))).toEqual([]);
    expect([...CALLABLE_TOOLS, ...writes].sort()).toEqual([...EXPECTED_TOOLS].sort());
  });

  it("the --reads pass has no arguments for a write tool or a month tool either", () => {
    for (const name of [...WRITE_TOOL_NAMES, ...MONTH_TOOL_NAMES, ...EDITOR_TOOL_NAMES, ...SERVICE_EDITOR_TOOL_NAMES, ...SERVICE_DELETE_TOOL_NAMES, ...SERVICE_MESSAGE_TOOL_NAMES, ...KIDS_TOOL_NAMES, ...PROPOSAL_REVIEW_TOOL_NAMES, ...SONG_TOOL_NAMES, ...MEMBER_TOOL_NAMES, ...RULE_TOOL_NAMES]) expect(() => readCheckArguments(name, {}), name).toThrow();
  });

  it("is the ONLY place the script builds a tools/call: one \"tools/call\" quoted literal, shared via TOOLS_CALL_METHOD", () => {
    // Comments are stripped first: prose may say `tools/call`, code may not.
    const literals = [...code.matchAll(/["'`]tools\/call["'`]/g)];
    expect(literals).toHaveLength(1);
    expect(code).toMatch(/export const TOOLS_CALL_METHOD = "tools\/call";/);
    const builder = code.slice(code.indexOf("export function toolCallRequest("));
    const body = builder.slice(0, builder.indexOf("\n}\n"));
    expect(body).toContain("rpc(TOOLS_CALL_METHOD");
    // Exactly the constant's own definition plus its two consumers (toolCallRequest
    // and createMcpRequest's guard) — never a second "tools/call" string of their own.
    expect([...code.matchAll(/\bTOOLS_CALL_METHOD\b/g)]).toHaveLength(3);
    // main() routes every call through it: ping twice (steps 7 and 8) and the --reads loop.
    expect([...code.matchAll(/toolCallRequest\(/g)].length).toBeGreaterThanOrEqual(4);
  });

  it("names each write tool exactly once in code — in WRITE_TOOL_NAMES — so nothing else can reach one (the boundary probe's constant is the one named exception)", () => {
    for (const name of WRITE_TOOL_NAMES) {
      expect([...code.matchAll(new RegExp(`["'\`]${name}["'\`]`, "g"))], name).toHaveLength(1);
    }
    // The probe is a people write: named in MEMBER_TOOL_NAMES, MEMBER_WRITE_NAMES and the probe's own constant.
    expect(BOUNDARY_PROBE_TOOL).toBe("set_member_access");
    expect(code).toMatch(/export const BOUNDARY_PROBE_TOOL = "set_member_access";/);
    expect([...code.matchAll(/["'`]set_member_access["'`]/g)]).toHaveLength(3);
    expect(code).toMatch(/export const WRITE_TOOL_NAMES = \["unpublish_service", "publish_service", "swap_assignment", "edit_setlist"\];/);
  });

  it("control: a second tools/call planted in the script is caught", () => {
    const planted = `${code}\nconst x = rpc("tools/call", { name: "edit_setlist", arguments: {} });\n`;
    expect([...planted.matchAll(/["'`]tools\/call["'`]/g)]).toHaveLength(2);
    expect([...planted.matchAll(/["'`]edit_setlist["'`]/g)]).toHaveLength(2);
  });
});

describe("the admin-tier boundary probe (ADR-0083 addendum) — the ONE exception to DV1", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("isBoundaryProbe: only set_member_access, only {} or { toolsVersion: string }, only under --expect-tier admin", () => {
    expect(isBoundaryProbe("set_member_access", {}, "admin")).toBe(true);
    expect(isBoundaryProbe("set_member_access", { toolsVersion: "abc" }, "admin")).toBe(true);
    // Any other tier.
    expect(isBoundaryProbe("set_member_access", {}, "full")).toBe(false);
    expect(isBoundaryProbe("set_member_access", {}, undefined)).toBe(false);
    // Any other argument shape: a field set_member_access's schema knows, a stray one, a non-string version, a non-object.
    for (const args of [
      { memberId: "m-1" },
      { enabled: false },
      { toolsVersion: "abc", memberId: "m-1" },
      { toolsVersion: 1 },
      { extra: true },
      [],
      null,
      undefined,
      "{}",
      Object.create({ memberId: "m-1" }),
    ]) {
      expect(isBoundaryProbe("set_member_access", args, "admin"), JSON.stringify(args)).toBe(false);
    }
    // Any other write, or any other name.
    for (const name of [...WRITE_TOOL_NAMES, ...SERVICE_MESSAGE_TOOL_NAMES, ...MEMBER_TOOL_NAMES, "SET_MEMBER_ACCESS", "probe"]) {
      if (name === "set_member_access") continue;
      expect(isBoundaryProbe(name, {}, "admin"), name).toBe(false);
    }
  });

  it("toolCallRequest builds the probe only under the admin tier, and refuses every other write there too", () => {
    expect(toolCallRequest("set_member_access", {}, 4, { expectTier: "admin" })).toEqual({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "set_member_access", arguments: {} },
    });
    expect(() => toolCallRequest("set_member_access", {})).toThrow(/DV1/);
    expect(() => toolCallRequest("set_member_access", {}, 1, { expectTier: "full" })).toThrow(/DV1/);
    expect(() => toolCallRequest("set_member_access", { memberId: "m-1", enabled: false }, 1, { expectTier: "admin" })).toThrow(/DV1/);
    for (const name of [...WRITE_TOOL_NAMES, ...MEMBER_TOOL_NAMES].filter((n: string) => n !== "set_member_access")) {
      expect(() => toolCallRequest(name, {}, 1, { expectTier: "admin" }), name).toThrow(/DV1/);
    }
  });

  it("createMcpRequest sends the probe only when bound to the admin tier, and refuses any other argument shape before fetch", async () => {
    const fetchMock = vi.fn(async () => ({ status: 200, headers: new Headers(), text: async () => "{}" }));
    vi.stubGlobal("fetch", fetchMock);
    const probe = rpc(TOOLS_CALL_METHOD, { name: "set_member_access", arguments: {} });
    const loaded = rpc(TOOLS_CALL_METHOD, { name: "set_member_access", arguments: { memberId: "m-1", enabled: false } });

    await expect(createMcpRequest({ origin: "https://example.test", bypass: {} })("t", probe)).rejects.toThrow(/DV1/);
    await expect(
      createMcpRequest({ origin: "https://example.test", bypass: {}, expectTier: "full" })("t", probe),
    ).rejects.toThrow(/DV1/);
    const adminSend = createMcpRequest({ origin: "https://example.test", bypass: {}, expectTier: "admin" });
    await expect(adminSend("t", loaded)).rejects.toThrow(/DV1/);
    expect(fetchMock).not.toHaveBeenCalled();

    await adminSend("t", probe);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("checkBoundaryProbe passes ONLY the SDK's unknown-tool error — a validation error on a registered tool fails", () => {
    expect(checkBoundaryProbe({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Tool set_member_access not found" } }).ok).toBe(true);
    // What a REGISTERED set_member_access answers to {}: the boundary is broken, even though nothing was written.
    expect(
      checkBoundaryProbe({
        jsonrpc: "2.0",
        id: 1,
        result: { isError: true, content: [{ type: "text", text: "Input validation error: Invalid arguments for tool set_member_access" }] },
      }).ok,
    ).toBe(false);
    expect(checkBoundaryProbe({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Input validation error" } }).ok).toBe(false);
    expect(checkBoundaryProbe({ jsonrpc: "2.0", id: 1, result: { content: [] } }).ok).toBe(false);
    expect(checkBoundaryProbe(null).ok).toBe(false);
  });
});

describe("expectedToolsForTier (ADR-0083)", () => {
  it("full = EXPECTED_TOOLS without the five claude.ai-only app tools (the smoke's grant is a loopback one)", () => {
    expect(APP_ONLY_TOOL_NAMES).toEqual([
      "check_proposal_edits",
      "save_proposal_edits",
      "check_service_edits_app",
      "save_service_edits_app",
      "delete_services_app",
    ]);
    for (const name of APP_ONLY_TOOL_NAMES) expect(EXPECTED_TOOLS).toContain(name);
    expect(expectedToolsForTier("full")).toEqual(EXPECTED_TOOLS_NO_APPS);
    expect(EXPECTED_TOOLS_NO_APPS).toEqual(EXPECTED_TOOLS.filter((n: string) => !APP_ONLY_TOOL_NAMES.includes(n)));
    expect(EXPECTED_TOOLS_NO_APPS).toHaveLength(EXPECTED_TOOLS.length - APP_ONLY_TOOL_NAMES.length);
  });

  it("admin = EXPECTED_TOOLS without Kids, people, the rule tools and the app-only tools; no people, Kids or rule tool of any kind", () => {
    expect(expectedToolsForTier("admin")).toEqual(ADMIN_TIER_TOOL_NAMES_NO_APPS);
    expect(SUPER_ADMIN_ONLY_TOOL_NAMES).toEqual([...KIDS_TOOL_NAMES, ...MEMBER_TOOL_NAMES, ...RULE_TOOL_NAMES]);
    expect(ADMIN_TIER_TOOL_NAMES).toEqual(EXPECTED_TOOLS.filter((n: string) => !SUPER_ADMIN_ONLY_TOOL_NAMES.includes(n)));
    expect(ADMIN_TIER_TOOL_NAMES_NO_APPS).toEqual(ADMIN_TIER_TOOL_NAMES.filter((n: string) => !APP_ONLY_TOOL_NAMES.includes(n)));
    expect(ADMIN_TIER_TOOL_NAMES).toHaveLength(EXPECTED_TOOLS.length - SUPER_ADMIN_ONLY_TOOL_NAMES.length);
    for (const name of SUPER_ADMIN_ONLY_TOOL_NAMES) expect(ADMIN_TIER_TOOL_NAMES, name).not.toContain(name);
    expect(ADMIN_TIER_TOOL_NAMES).not.toContain(BOUNDARY_PROBE_TOOL);
  });

  it("the read list (adminRead) = ping and the ten reads, no write of any kind, in EXPECTED_TOOLS' own order", () => {
    expect(READ_TIER_TOOL_NAMES).toEqual([
      "ping",
      "get_service",
      "list_services",
      "search_songs",
      "get_song",
      "get_member_availability",
      "get_participation",
      "list_proposals",
      ...ADMIN_READ_TOOL_NAMES,
    ]);
    expect([...READ_TIER_TOOL_NAMES].sort()).toEqual(["ping", ...READ_TOOL_NAMES, ...ADMIN_READ_TOOL_NAMES].sort());
    expect(READ_TIER_TOOL_NAMES).toEqual(EXPECTED_TOOLS.filter((n: string) => READ_TIER_TOOL_NAMES.includes(n)));
    for (const name of READ_TIER_TOOL_NAMES) expect(expectedAnnotations(name), name).toEqual(READ_ONLY_ANNOTATIONS);
    expect(() => expectedToolsForTier("read")).toThrow();
  });

  it("checkToolList checks against the list it is given", () => {
    const listed = (names: string[]) => names.map((name) => ({ name, annotations: expectedAnnotations(name) }));
    expect(checkToolList(listed(READ_TIER_TOOL_NAMES), READ_TIER_TOOL_NAMES).ok).toBe(true);
    expect(checkToolList(listed([...READ_TIER_TOOL_NAMES, "edit_setlist"]), READ_TIER_TOOL_NAMES).ok).toBe(false);
    expect(checkToolList(listed(EXPECTED_TOOLS_NO_APPS), EXPECTED_TOOLS_NO_APPS).ok).toBe(true);
    expect(checkToolList(listed(EXPECTED_TOOLS), EXPECTED_TOOLS_NO_APPS).ok).toBe(false);
    // The default is still the claude.ai list.
    expect(checkToolList(listed(EXPECTED_TOOLS)).ok).toBe(true);
  });
});

describe("createMcpRequest — DV1 is structural, not only lexical (P3-R25)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("refuses a write tool's name at the send path itself, before any fetch — even a body toolCallRequest never built", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const send = createMcpRequest({ origin: "https://example.test", bypass: {} });
    for (const name of WRITE_TOOL_NAMES) {
      // Built by hand with `rpc`, never through `toolCallRequest` — which would
      // throw first and so could never prove THIS guard exists on its own.
      const body = rpc(TOOLS_CALL_METHOD, { name, arguments: {} });
      await expect(send("token", body), name).rejects.toThrow(/DV1/);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses any other name outside CALLABLE_TOOLS the same way", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const send = createMcpRequest({ origin: "https://example.test", bypass: {} });
    const body = rpc(TOOLS_CALL_METHOD, { name: "probe", arguments: {} });
    await expect(send("token", body)).rejects.toThrow(/CALLABLE_TOOLS/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("still sends a tools/call naming a callable tool", async () => {
    const fetchMock = vi.fn(async (_url: string) => ({
      status: 200,
      headers: new Headers({ "content-type": "application/json" }),
      text: async () => "{}",
    }));
    vi.stubGlobal("fetch", fetchMock);
    const send = createMcpRequest({ origin: "https://example.test", bypass: {} });
    const body = rpc(TOOLS_CALL_METHOD, { name: "ping", arguments: {} });
    await send("token", body);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe("https://example.test/api/mcp");
  });

  it("passes a non-tools/call request straight through untouched", async () => {
    const fetchMock = vi.fn(async () => ({
      status: 200,
      headers: new Headers({ "content-type": "application/json" }),
      text: async () => "{}",
    }));
    vi.stubGlobal("fetch", fetchMock);
    const send = createMcpRequest({ origin: "https://example.test", bypass: {} });
    // `tools/list`, `initialize`, … — the guard only inspects a `tools/call`.
    await send("token", rpc("tools/list"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("readCheckArguments", () => {
  it("every fixed tool (excluding get_song and get_service) has {} or a trivial short query, never a write shape", () => {
    for (const name of READ_TOOL_NAMES) {
      if (name === "get_song" || name === "get_service") continue;
      expect(readCheckArguments(name, {})).toBeTypeOf("object");
    }
    expect(readCheckArguments("search_songs", {})).toEqual({ query: "a" });
  });

  it("get_song takes the songId handed in from search_songs's result", () => {
    expect(readCheckArguments("get_song", { songId: "song-123" })).toEqual({ songId: "song-123" });
  });

  it("get_song throws (caught by main()'s own per-tool try, printed as get_song's FAIL line) when no songId was ever found", () => {
    expect(() => readCheckArguments("get_song", {})).toThrow(/songId/);
    expect(() => readCheckArguments("get_song", { serviceId: "role-1" })).toThrow(/songId/);
  });

  it("get_service selects BY ID when list_services named one, never {} (so it can't hit its own tie refusal)", () => {
    expect(readCheckArguments("get_service", { serviceId: "role-sun-1004" })).toEqual({
      serviceId: "role-sun-1004",
    });
  });

  it("get_service falls back to {} (never throws) when list_services named no service — the empty-month case", () => {
    expect(readCheckArguments("get_service", {})).toEqual({});
    expect(readCheckArguments("get_service", { songId: "song-1" })).toEqual({});
  });
});

describe("songIdFromSearchResult", () => {
  it("reads the first song's id, ignoring everything else in the payload", () => {
    expect(songIdFromSearchResult({ songs: [{ id: "song-1", title: "Grande" }, { id: "song-2" }] })).toBe("song-1");
  });

  it("returns null for an empty or malformed payload — never throws", () => {
    expect(songIdFromSearchResult({ songs: [] })).toBeNull();
    expect(songIdFromSearchResult({})).toBeNull();
    expect(songIdFromSearchResult(null)).toBeNull();
    expect(songIdFromSearchResult({ songs: [{}] })).toBeNull();
  });
});

describe("serviceIdFromListResult", () => {
  it("reads the first service's id, ignoring everything else in the payload", () => {
    expect(
      serviceIdFromListResult({ services: [{ serviceId: "role-sun-1004", date: "2026-10-04" }, { serviceId: "role-sun-1011" }] }),
    ).toBe("role-sun-1004");
  });

  it("returns null for an empty or malformed payload (an empty month) — never throws", () => {
    expect(serviceIdFromListResult({ services: [] })).toBeNull();
    expect(serviceIdFromListResult({})).toBeNull();
    expect(serviceIdFromListResult(null)).toBeNull();
    expect(serviceIdFromListResult({ services: [{}] })).toBeNull();
  });
});

describe("isAmbiguousServiceRefusal", () => {
  it("true only for get_service's OWN A15 shape: isError with 2+ candidates", () => {
    expect(
      isAmbiguousServiceRefusal({
        isError: true,
        structuredContent: { candidates: [{ serviceId: "a" }, { serviceId: "b" }] },
      }),
    ).toBe(true);
  });

  it("false for a success result, a single-candidate refusal, a catalogue-unreadable refusal, or garbage", () => {
    expect(isAmbiguousServiceRefusal({ isError: false, structuredContent: { candidates: [{ serviceId: "a" }, { serviceId: "b" }] } })).toBe(false);
    expect(isAmbiguousServiceRefusal({ isError: true, structuredContent: { candidates: [{ serviceId: "a" }] } })).toBe(false);
    expect(isAmbiguousServiceRefusal({ isError: true, structuredContent: { failedSources: ["roles"] } })).toBe(false);
    expect(isAmbiguousServiceRefusal({ isError: true })).toBe(false);
    expect(isAmbiguousServiceRefusal(null)).toBe(false);
    expect(isAmbiguousServiceRefusal(undefined)).toBe(false);
  });
});

describe("readCheckDetail", () => {
  it("counts only — a payload carrying a name never leaks it into the detail string", () => {
    const detail = readCheckDetail("get_member_availability", {
      members: [{ memberId: "mem-1", name: "Anel Confidencial" }],
    });
    expect(detail).toBe("1 members");
    expect(detail).not.toContain("Anel");
  });

  it("reports both counts for get_participation, and falls back to a fixed word for an unknown shape", () => {
    expect(readCheckDetail("get_participation", { members: [1, 2], services: [1] })).toBe("2 members, 1 services");
    expect(readCheckDetail("get_service", {})).toBe("1 service");
    expect(readCheckDetail("nonexistent_tool", { x: 1 })).toBe("ok");
    expect(readCheckDetail("list_services", null)).toBe("ok");
  });
});

describe("formatReadCheckLine / summarizeReadChecks", () => {
  it("formats a PASS and a FAIL line, and a counts-only summary", () => {
    expect(formatReadCheckLine("list_services", { ok: true, detail: "3 services" })).toBe("  PASS list_services — 3 services");
    expect(formatReadCheckLine("get_song", { ok: false, detail: "HTTP 500" })).toBe("  FAIL get_song — HTTP 500");
    expect(summarizeReadChecks([{ ok: true }, { ok: true }, { ok: false }])).toBe("  reads: 2/3 passed");
  });
});

describe("SmokeError", () => {
  it("formats the server's fixed error (and description, when present)", () => {
    const err = new SmokeError(401, { error: "invalid_token" });
    expect(err.status).toBe(401);
    expect(err.message).toBe("HTTP 401 invalid_token");

    const withDescription = new SmokeError(400, { error: "invalid_request", error_description: "bad thing" });
    expect(withDescription.message).toBe("HTTP 400 invalid_request — bad thing");
  });

  it("names a missing error field rather than throwing on a malformed body", () => {
    expect(new SmokeError(500, null).message).toBe("HTTP 500 (no error field)");
    expect(new SmokeError(500, {}).message).toBe("HTTP 500 (no error field)");
  });
});

describe("a signed client id proves this script's registration contract still matches the server (control)", () => {
  it("verifies through the same jose SignJWT shape the server's tokens.ts produces", async () => {
    // Not a script export — a sanity control that the fixtures above (KEY length,
    // PREVIEW_ORIGIN) are wired the way the real signing functions expect, so a
    // future drift in MIN_SECRET_BYTES fails a test here instead of only in prod.
    const token = await new SignJWT({ typ: "at", iss: PREVIEW_ORIGIN, aud: resourceFor(PREVIEW_ORIGIN), sub: "s", grant: "g", jti: "j" })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(KEY);
    expect(decodeJwtPayloadUnsafe(token)).toMatchObject({ grant: "g" });
  });
});
