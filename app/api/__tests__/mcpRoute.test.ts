// `/api/mcp` — P0 plan step 9 (the endpoint and its one tool, `ping`) plus P1's
// seven read tools (steps 4-7): `get_service`, `list_services`, `search_songs`,
// `get_song`, `get_member_availability`, `get_participation`, `list_proposals`,
// and P3's four write tools (step 12): `unpublish_service`, `publish_service`,
// `swap_assignment`, `edit_setlist` — registered, listed as destructive, and
// refused by the SDK's own schema validation before their handlers run.
// Ungated by the session middleware, so it authenticates itself: every request
// passes the preflight and the whole bearer check before anything reaches the
// MCP server (spec I6), on every method.
//
// The live member record is mocked (repo convention) and
// `sanity/lib/serverClient` is the shared in-memory dataset, so the REAL grant
// store runs underneath: a revoked grant is really revoked in the stored
// document, and the 30 s grant cache really serves the second request.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const h = await vi.hoisted(async () => {
  // `serverInfo.version` is read ONCE, when the route module loads — as on
  // Vercel, where the commit is fixed for the life of a deployment — so it is
  // set here, before the import below. `vi.unstubAllEnvs()` restores it later.
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "0123456789abcdef0123456789abcdef01234567");
  const { createInMemorySanity } = await import("./inMemorySanity");
  return {
    ...createInMemorySanity(),
    getMemberAccess: vi.fn(),
    /** Every request the route handed to the MCP handler, in order. */
    forwarded: [] as Request[],
    /** When on, each per-request server also gets a test-only `probe` tool (see the mcp-handler mock). */
    probe: { enabled: false },
    /** The read tools' Sanity clients; the read-tool tests wire them to the fixture responder. */
    operationalFetch: vi.fn(),
    rawFetch: vi.fn(),
    /** The four write tools' domain functions (`*Commit`), stubbed: nothing here may reach one. */
    domain: {
      saveSetlist: vi.fn(),
      swapRoles: vi.fn(),
      publishReady: vi.fn(),
      unpublishRoles: vi.fn(),
    },
    /**
     * `swap_assignment`'s own admission read (`loadSwapAdmission`), stubbed only
     * for the registered-path wiring test below: it must resolve `{ ok: true }`
     * before that test's call can reach `swapRoles` at all.
     */
    loadSwapAdmission: vi.fn(),
    /** `edit_service_message`'s writer, stubbed for the admin-actor test only (the real one reads Sanity). */
    editServiceThreadMessage: vi.fn(),
  };
});

vi.mock("@/app/utils/memberAccess", () => ({ getMemberAccess: (id: string) => h.getMemberAccess(id) }));
vi.mock("@/sanity/lib/serverClient", () => ({ writeClient: h.writeClient, serverClient: { fetch: vi.fn() } }));
// The read tools' import of `operationalClient`/`rawIntegrityClient` must never
// reach `sanity/env.ts`, which throws when `NEXT_PUBLIC_SANITY_*` is unset (as
// it is under vitest). Inert unless a test wires them: only the read-tool
// tests below call `fetch`, and they answer it from the service fixture store.
vi.mock("@/sanity/lib/operationalClient", () => ({
  operationalClient: { fetch: (...a: unknown[]) => h.operationalFetch(...a) },
  rawIntegrityClient: { fetch: (...a: unknown[]) => h.rawFetch(...a) },
}));
// The write tools' `*Commit` modules (ADR-0043), replaced by spies. The route
// test proves the REGISTERED path: the SDK validates a write's input before its
// handler runs, so a schema-invalid call must reach none of these. Each tool's
// own suite drives the real module; here a call would be the bug.
vi.mock("@/app/utils/setlistSaveCommit", () => ({ saveSetlist: h.domain.saveSetlist }));
vi.mock("@/app/utils/roleSwapCommit", () => ({ swapRoles: h.domain.swapRoles }));
vi.mock("@/app/utils/publishReadyCommit", () => ({ publishReady: h.domain.publishReady }));
vi.mock("@/app/utils/roleUnpublishCommit", () => ({ unpublishRoles: h.domain.unpublishRoles }));
// `swap_assignment`'s admission (`loadSwapAdmission`) is real everywhere EXCEPT
// the registered-path wiring test, which stubs it to reach `swapRoles` without
// wiring the whole catalogue snapshot — every other export (`swapServiceLabel`,
// used by `editSetlist.ts` too) stays the real implementation.
vi.mock("@/app/mcp/writes/swapAdmission", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/mcp/writes/swapAdmission")>();
  return { ...actual, loadSwapAdmission: (...args: Parameters<typeof actual.loadSwapAdmission>) => h.loadSwapAdmission(...args) };
});

// `edit_service_message`'s writer: only the admin-actor test calls it; every other export is real.
vi.mock("@/app/utils/serviceThreadCommit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/utils/serviceThreadCommit")>();
  return { ...actual, editServiceThreadMessage: (...args: unknown[]) => h.editServiceThreadMessage(...args) };
});

// The REAL mcp-handler, observed: the wrapper records every request the route
// forwards (so a refusal can assert the handler was never called at all), and
// can add a test-only `probe` tool that reports what a tool actually sees —
// every header on `ctx.http.req`, and `ctx.http.authInfo`. The init runs per
// request, so the probe exists only in the tests that switch it on.
vi.mock("mcp-handler", async (importOriginal) => {
  const actual = await importOriginal<typeof import("mcp-handler")>();
  const { z } = await import("zod");
  return {
    ...actual,
    createMcpHandler: (...[init, options]: Parameters<typeof actual.createMcpHandler>) => {
      const handler = actual.createMcpHandler(async (server) => {
        await init(server);
        if (!h.probe.enabled) return;
        server.registerTool(
          "probe",
          { inputSchema: z.object({}).strict(), annotations: { readOnlyHint: true } },
          async (_args, ctx) => ({
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  headers: Object.fromEntries(ctx.http?.req?.headers ?? []),
                  authInfo: ctx.http?.authInfo ?? null,
                }),
              },
            ],
          }),
        );
      }, options);
      return async (request: Request) => {
        h.forwarded.push(request);
        return handler(request);
      };
    },
  };
});

import { DELETE, GET, POST } from "@/app/api/mcp/route";
import { LEGACY_PROPOSAL_CARD_URI, PROPOSAL_CARD_URI } from "@/app/mcp/apps/proposalCard";
import { PROPOSAL_CARD_HTML } from "@/mcp-app/generated/proposalCardHtml";
import { memberResponder } from "@/app/mcp/reads/__tests__/memberFixtures";
import { FROZEN_EVENING, readToolStore, scopedResponder } from "@/app/mcp/reads/__tests__/readToolFixtures";
import { songResponder } from "@/app/mcp/reads/__tests__/songFixtures";
// The dev-smoke script's own expectation of the route's registration — imported,
// never re-typed, so the two can't drift apart silently (a 9th tool would fail
// THIS test, not just surface on Frank's next `--reads` run).
import { ADMIN_READ_TOOL_NAMES, EDITOR_TOOL_NAMES, EXPECTED_TOOLS, MONTH_TOOL_NAMES, SERVICE_DELETE_TOOL_NAMES, SERVICE_EDITOR_TOOL_NAMES, SERVICE_MESSAGE_TOOL_NAMES, KIDS_TOOL_NAMES, PROPOSAL_REVIEW_TOOL_NAMES, SONG_TOOL_NAMES, MEMBER_TOOL_NAMES, RULE_TOOL_NAMES, WRITE_TOOL_NAMES, expectedAnnotations } from "@/scripts/mcp-dev-smoke.mjs";
import { WRITE_REREAD_RULE } from "@/app/mcp/writes/runWriteTool";
import { NOTHING_WRITTEN, STALE_COPY } from "@/app/mcp/writes/refusals";
import { serviceError } from "@/app/utils/serviceMutation";
import * as mcpRoute from "@/app/api/mcp/route";
import {
  ADMIN_TIER_TOOLS,
  READ_TIER_TOOLS,
  SUPER_ADMIN_ONLY_TOOLS,
  TOOL_LIST_SCOPES,
  TOOL_LIST_VERSION,
  TOOL_LIST_VERSIONS,
  allowlistedServer,
  registerAllTools,
} from "@/app/mcp/toolList";
import {
  ADMIN_TIER_TOOL_NAMES,
  ADMIN_TIER_TOOL_NAMES_NO_APPS,
  APP_ONLY_TOOL_NAMES,
  EXPECTED_TOOLS_NO_APPS,
  READ_TIER_TOOL_NAMES,
  SUPER_ADMIN_ONLY_TOOL_NAMES,
} from "@/scripts/mcp-dev-smoke.mjs";
import { ADMIN_WRITES_CUTOFF, LEGACY_GRANT_CUTOFF } from "@/app/mcp/oauth/grantDocument";
import { STALE_TOOL_LIST_NOTE, TOOLS_VERSION_ARG, recordToolList, toolListDigest } from "@/app/mcp/toolListVersion";
import { PERSON_CONFIRMS_RULE } from "@/app/mcp/writes/confirmRule";

/**
 * The tool-list digests (ADR-0069), pinned. `SLICE_A_READ_DIGEST` is what a worship admin's slice A
 * connection holds: `adminRead` must keep it, so that connection sees no change and no refresh note.
 */
const FULL_DIGEST_PIN = "95e39dc5";
const FULL_NO_APPS_DIGEST_PIN = "aa83f9ab";
const ADMIN_DIGEST_PIN = "ef5745d6";
const ADMIN_NO_APPS_DIGEST_PIN = "b5cf035d";
const SLICE_A_READ_DIGEST = "f75b2615";
import { buildGrantDocument, newGrantId } from "@/app/mcp/oauth/grantDocument";
import { __clearGrantCache, createGrant, revokeGrant } from "@/app/mcp/oauth/grantStore";
import { PREVIEW_ORIGIN, PRODUCTION_ORIGIN, resourceFor } from "@/app/mcp/oauth/origin";
import { s256Challenge } from "@/app/mcp/oauth/pkce";
import { CLAUDE_AI_REDIRECT_URI } from "@/app/mcp/oauth/redirects";
import {
  clientHashOf,
  signAccessToken,
  signAuthorizationCode,
  signClientId,
  signRefreshToken,
} from "@/app/mcp/oauth/tokens";
import { DELIVERY_CAPABLE_IMPORTS } from "@/app/utils/__tests__/__fixtures__/deliveryCapableImports";
import { stripComments } from "@/scripts/lib/strip-comments.mjs";

const SECRET = "s".repeat(32);
const KEY = new TextEncoder().encode(SECRET);
const OTHER_KEY = new TextEncoder().encode("o".repeat(32));
const PREVIEW_HOST = "dev-owt-backstage.vercel.app";
const PRODUCTION_HOST = "owt-backstage.vercel.app";
const MEMBER = "frank";
const CLIENT_ID = "client-id-under-test";
const VERSION = "0123456";

// The EXACT challenges (R7), written out rather than rebuilt from the helpers
// under test.
const METADATA_URL = "https://dev-owt-backstage.vercel.app/.well-known/oauth-protected-resource/api/mcp";
const NO_TOKEN_CHALLENGE = `Bearer resource_metadata="${METADATA_URL}"`;
const INVALID_TOKEN_CHALLENGE = `Bearer error="invalid_token", resource_metadata="${METADATA_URL}"`;

const LEGACY_PROTOCOL = "2025-06-18";
const MODERN_PROTOCOL = "2026-07-28";

/**
 * Credentials a real caller may send beside the bearer — a browser session
 * cookie, and the Deployment Protection bypass the dev smoke sends on every
 * request. The route must forward neither to the MCP server.
 */
const CREDENTIAL_HEADERS = {
  cookie: "__Secure-next-auth.session-token=session-cookie-under-test",
  "x-vercel-protection-bypass": "bypass-secret-under-test",
};

/** The 2026-07-28 per-request envelope: the two REQUIRED `_meta` keys, plus clientInfo (SHOULD). */
const MODERN_META = {
  "io.modelcontextprotocol/protocolVersion": MODERN_PROTOCOL,
  "io.modelcontextprotocol/clientCapabilities": {},
  "io.modelcontextprotocol/clientInfo": { name: "vitest", version: "0" },
};

function liveAccess(role: string | null, active = true, ministries: string[] = ["worship"]) {
  return { active, role, ministries, managesMinistries: [] };
}

function stubEnv(env: { vercelEnv?: string; disabled?: string; secret?: string } = {}) {
  vi.stubEnv("VERCEL_ENV", env.vercelEnv ?? "preview");
  vi.stubEnv("MCP_OAUTH_SECRET", env.secret ?? SECRET);
  if (env.disabled !== undefined) vi.stubEnv("MCP_DISABLED", env.disabled);
}

/** A live grant in the in-memory dataset, created by the real grant store. */
async function liveGrant(
  opts: { sub?: string; origin?: string; client?: "claude" | "chatgpt" | "loopback" } = {},
): Promise<string> {
  const created = await createGrant({
    sub: opts.sub ?? MEMBER,
    clientId: CLIENT_ID,
    origin: opts.origin ?? PREVIEW_ORIGIN,
    client: opts.client ?? "claude",
  });
  if (!created.ok) throw new Error("fixture: grant not created");
  return created.grantId;
}

async function accessToken(
  grantId: string,
  opts: { sub?: string; origin?: string; key?: Uint8Array; now?: Date } = {},
): Promise<string> {
  const { token } = await signAccessToken({
    key: opts.key ?? KEY,
    origin: opts.origin ?? PREVIEW_ORIGIN,
    sub: opts.sub ?? MEMBER,
    grantId,
    ...(opts.now ? { now: opts.now } : {}),
  });
  return token;
}

/** An access-token-shaped JWT with hand-picked `iss`/`aud`, signed with the real key. */
function craftedAccessToken(grantId: string, claims: { iss: string; aud: string }): Promise<string> {
  return new SignJWT({ typ: "at", iss: claims.iss, aud: claims.aud, sub: MEMBER, grant: grantId, jti: "crafted" })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(KEY);
}

function rpc(method: string, params?: unknown, id = 1) {
  return { jsonrpc: "2.0", id, method, ...(params !== undefined ? { params } : {}) };
}

const INITIALIZE = rpc("initialize", {
  protocolVersion: LEGACY_PROTOCOL,
  capabilities: {},
  clientInfo: { name: "vitest", version: "0" },
});

interface RequestOptions {
  /** A token sent as `Authorization: Bearer <token>`. */
  token?: string;
  /** A raw `Authorization` header, verbatim (wins over `token`). */
  authorization?: string;
  host?: string;
  method?: "GET" | "POST" | "DELETE";
  /** Query string appended to the URL, e.g. `?access_token=…`. */
  search?: string;
  /** Any further headers, verbatim (e.g. a cookie the route must not forward). */
  headers?: Record<string, string>;
}

function mcpRequest(body: unknown, opts: RequestOptions = {}): Request {
  const method = opts.method ?? "POST";
  const headers: Record<string, string> = {
    host: opts.host ?? PREVIEW_HOST,
    accept: "application/json, text/event-stream",
  };
  if (method === "POST") headers["content-type"] = "application/json";
  const isInitialize = typeof body === "object" && body !== null && (body as { method?: unknown }).method === "initialize";
  if (!isInitialize) headers["mcp-protocol-version"] = LEGACY_PROTOCOL;
  if (opts.authorization !== undefined) headers.authorization = opts.authorization;
  else if (opts.token !== undefined) headers.authorization = `Bearer ${opts.token}`;
  Object.assign(headers, opts.headers);
  return new Request(`https://ignored.example/api/mcp${opts.search ?? ""}`, {
    method,
    headers,
    ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
  });
}

/**
 * A 2026-07-28 request: the envelope rides in `params._meta`, and the SDK
 * requires `MCP-Protocol-Version`, `Mcp-Method` and — for a named target like
 * `tools/call` — an `Mcp-Name` equal to `params.name`.
 */
function modernRequest(
  method: string,
  params: Record<string, unknown>,
  opts: { token?: string; name?: string; id?: number; headers?: Record<string, string> } = {},
): Request {
  const headers: Record<string, string> = {
    host: PREVIEW_HOST,
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
    "mcp-protocol-version": MODERN_PROTOCOL,
    "mcp-method": method,
  };
  if (opts.name !== undefined) headers["mcp-name"] = opts.name;
  if (opts.token !== undefined) headers.authorization = `Bearer ${opts.token}`;
  Object.assign(headers, opts.headers);
  return new Request("https://ignored.example/api/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: opts.id ?? 1, method, params: { ...params, _meta: MODERN_META } }),
  });
}

/** The modern era answers a plain JSON-RPC body, not an SSE stream. */
async function modernResult(res: Response): Promise<Record<string, unknown>> {
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toMatch(/^application\/json/);
  const message = (await res.json()) as Record<string, unknown>;
  expect(message.error).toBeUndefined();
  return message.result as Record<string, unknown>;
}

/**
 * Reads a response body for at most `ms`. `done: false` means the server was
 * still holding the stream open — it is then cancelled, so a held stream
 * cannot keep the suite alive.
 */
async function readWithin(res: Response, ms: number): Promise<{ done: boolean; text: string }> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const deadline = Date.now() + ms;
  let text = "";
  for (;;) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const chunk = await Promise.race([
      reader.read(),
      new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), remaining)),
    ]);
    if (chunk === "timeout") break;
    if (chunk.done) return { done: true, text };
    text += decoder.decode(chunk.value);
  }
  await reader.cancel();
  return { done: false, text };
}

function sseMessages(text: string): Record<string, unknown>[] {
  return text
    .split(/\r?\n\r?\n/)
    .map((event) =>
      event
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /, ""))
        .join("\n"),
    )
    .filter((data) => data !== "")
    .map((data) => JSON.parse(data) as Record<string, unknown>);
}

/** The single JSON-RPC response carried by a 200 SSE stream. */
async function rpcResponse(res: Response): Promise<Record<string, unknown>> {
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toMatch(/^text\/event-stream/);
  const messages = sseMessages(await res.text());
  expect(messages).toHaveLength(1);
  return messages[0]!;
}

async function rpcResult(res: Response): Promise<Record<string, unknown>> {
  const message = await rpcResponse(res);
  expect(message.error).toBeUndefined();
  return message.result as Record<string, unknown>;
}

/** The R7 401: exact challenge, small fixed JSON body, no-store. */
async function expectUnauthorized(res: Response, cause: "no_token" | "invalid_token") {
  expect(res.status).toBe(401);
  expect(res.headers.get("www-authenticate")).toBe(cause === "no_token" ? NO_TOKEN_CHALLENGE : INVALID_TOKEN_CHALLENGE);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("content-type")).toMatch(/^application\/json/);
  expect(await res.json()).toEqual({ error: cause === "no_token" ? "unauthorized" : "invalid_token" });
}

/** Sends a tools/call for ping and asserts the request was refused before any dispatch. */
async function expectRefused(opts: RequestOptions, cause: "no_token" | "invalid_token") {
  const forwardedBefore = h.forwarded.length;
  await expectUnauthorized(await POST(mcpRequest(rpc("tools/call", { name: "ping", arguments: {} }), opts)), cause);
  // The MCP handler was not called for this request: nothing downstream could have run.
  expect(h.forwarded).toHaveLength(forwardedBefore);
}

let consoleSpies: ReturnType<typeof vi.spyOn>[];

function consoleText(): string {
  return consoleSpies
    .flatMap((spy) => spy.mock.calls.map((call: unknown[]) => call.map(String).join(" ")))
    .join("\n");
}

beforeEach(() => {
  vi.clearAllMocks();
  h.reset();
  h.forwarded.length = 0;
  h.probe.enabled = false;
  __clearGrantCache();
  stubEnv();
  h.getMemberAccess.mockResolvedValue(liveAccess("super-admin"));
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation(() => {}),
  );
});

afterEach(() => {
  // Whatever happened, no token (every one of ours is a JWT: `eyJ…`) reached a log line.
  expect(consoleText()).not.toMatch(/eyJ/);
  vi.unstubAllEnvs();
  for (const spy of consoleSpies) spy.mockRestore();
});

// ── the bearer check ───────────────────────────────────────────────────────

describe("/api/mcp — no bearer token: 401 without an error code (RFC 6750 §3.1)", () => {
  it("refuses a request with no Authorization header", async () => {
    await expectRefused({}, "no_token");
    expect(h.getMemberAccess).not.toHaveBeenCalled();
  });

  it("refuses another scheme, even one carrying a valid token", async () => {
    const token = await accessToken(await liveGrant());
    await expectRefused({ authorization: "Basic dXNlcjpwYXNz" }, "no_token");
    await expectRefused({ authorization: `Token ${token}` }, "no_token");
    await expectRefused({ authorization: token }, "no_token");
  });

  it("refuses an empty bearer", async () => {
    await expectRefused({ authorization: "Bearer" }, "no_token");
    await expectRefused({ authorization: "Bearer    " }, "no_token");
    await expectRefused({ authorization: "" }, "no_token");
  });

  it("ignores a token in the query string", async () => {
    const token = await accessToken(await liveGrant());
    await expectRefused({ search: `?access_token=${token}` }, "no_token");
  });

  it("ignores a token in the body", async () => {
    const token = await accessToken(await liveGrant());
    const request = mcpRequest({ ...rpc("tools/list"), access_token: token });
    await expectUnauthorized(await POST(request), "no_token");
    expect(h.forwarded).toHaveLength(0);
  });
});

describe("/api/mcp — an invalid token: 401 invalid_token", () => {
  it("refuses a malformed token without touching the dataset", async () => {
    const fetchSpy = vi.spyOn(h.writeClient, "fetch");
    await expectRefused({ token: "not-a-jwt" }, "invalid_token");
    await expectRefused({ token: "abc.def.ghi" }, "invalid_token");
    await expectRefused({ authorization: "Bearer two tokens" }, "invalid_token");
    await expectRefused({ authorization: "Bearer <script>" }, "invalid_token");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(h.getMemberAccess).not.toHaveBeenCalled();
  });

  it("refuses an expired token", async () => {
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    await expectRefused({ token: await accessToken(await liveGrant(), { now: eightDaysAgo }) }, "invalid_token");
  });

  it("refuses a token minted for the other origin's resource", async () => {
    const grantId = await liveGrant();
    await expectRefused({ token: await accessToken(grantId, { origin: PRODUCTION_ORIGIN }) }, "invalid_token");
  });

  it("refuses a wrong audience alone (right issuer, right key)", async () => {
    const token = await craftedAccessToken(await liveGrant(), { iss: PREVIEW_ORIGIN, aud: resourceFor(PRODUCTION_ORIGIN) });
    await expectRefused({ token }, "invalid_token");
  });

  it("refuses a wrong issuer alone (right audience, right key)", async () => {
    const token = await craftedAccessToken(await liveGrant(), { iss: PRODUCTION_ORIGIN, aud: resourceFor(PREVIEW_ORIGIN) });
    await expectRefused({ token }, "invalid_token");
  });

  it("control: the crafted token with the right issuer and audience IS accepted", async () => {
    const token = await craftedAccessToken(await liveGrant(), { iss: PREVIEW_ORIGIN, aud: resourceFor(PREVIEW_ORIGIN) });
    await rpcResult(await POST(mcpRequest(rpc("tools/list"), { token })));
  });

  it("refuses a refresh token, a code and a client id presented as access tokens (wrong typ)", async () => {
    const grantId = await liveGrant();
    const refresh = await signRefreshToken({ key: KEY, origin: PREVIEW_ORIGIN, sub: MEMBER, grantId, jti: "j" });
    const code = await signAuthorizationCode({
      key: KEY,
      origin: PREVIEW_ORIGIN,
      sub: MEMBER,
      clientId: CLIENT_ID,
      redirectUri: CLAUDE_AI_REDIRECT_URI,
      codeChallenge: s256Challenge("v".repeat(43)),
    });
    const clientId = await signClientId({ key: KEY, origin: PREVIEW_ORIGIN, redirectUris: [CLAUDE_AI_REDIRECT_URI] });
    await expectRefused({ token: refresh }, "invalid_token");
    await expectRefused({ token: code }, "invalid_token");
    await expectRefused({ token: clientId }, "invalid_token");
  });

  it("refuses a token signed with another secret", async () => {
    await expectRefused({ token: await accessToken(await liveGrant(), { key: OTHER_KEY }) }, "invalid_token");
  });
});

describe("/api/mcp — the grant and the live principal (spec O2, R13): 401 invalid_token", () => {
  it("refuses a revoked grant without looking up the member", async () => {
    const grantId = await liveGrant();
    const revoked = await revokeGrant(grantId, "test");
    expect(revoked.ok).toBe(true);
    await expectRefused({ token: await accessToken(grantId) }, "invalid_token");
    expect(h.getMemberAccess).not.toHaveBeenCalled();
  });

  it("refuses a missing grant", async () => {
    await expectRefused({ token: await accessToken(newGrantId()) }, "invalid_token");
    expect(h.getMemberAccess).not.toHaveBeenCalled();
  });

  it("refuses a grant whose subject is not the token's", async () => {
    const grantId = await liveGrant({ sub: "someone-else" });
    await expectRefused({ token: await accessToken(grantId, { sub: MEMBER }) }, "invalid_token");
    expect(h.getMemberAccess).not.toHaveBeenCalled();
  });

  it("refuses a grant issued on another origin", async () => {
    const id = newGrantId();
    h.docs.set(id, {
      ...buildGrantDocument({
        id,
        sub: MEMBER,
        clientId: CLIENT_ID,
        origin: PRODUCTION_ORIGIN,
        client: "claude",
        refreshJti: "j",
        createdAt: new Date().toISOString(),
      }),
      _rev: "r1",
    });
    await expectRefused({ token: await accessToken(id) }, "invalid_token");
    expect(h.getMemberAccess).not.toHaveBeenCalled();
  });

  it.each([
    ["an admin outside worship", liveAccess("admin", true, ["kids"])],
    ["a content-editor", liveAccess("content-editor")],
    ["a member", liveAccess("member")],
    ["a member with no role", liveAccess(null)],
  ])("refuses a subject demoted to %s", async (_label, access) => {
    h.getMemberAccess.mockResolvedValue(access);
    await expectRefused({ token: await accessToken(await liveGrant()) }, "invalid_token");
    expect(h.getMemberAccess).toHaveBeenCalledWith(MEMBER);
  });

  it("refuses a disabled (or deleted) subject, even one still marked super-admin", async () => {
    h.getMemberAccess.mockResolvedValue(liveAccess("super-admin", false));
    await expectRefused({ token: await accessToken(await liveGrant()) }, "invalid_token");
  });

  it("a revocation bites on the next request", async () => {
    const grantId = await liveGrant();
    const token = await accessToken(grantId);
    await rpcResult(await POST(mcpRequest(rpc("tools/list"), { token })));
    expect((await revokeGrant(grantId, "test")).ok).toBe(true);
    await expectRefused({ token }, "invalid_token");
  });

  it("serves the grant check from the 30 s cache", async () => {
    const token = await accessToken(await liveGrant());
    const fetchSpy = vi.spyOn(h.writeClient, "fetch");
    await rpcResult(await POST(mcpRequest(rpc("tools/list"), { token })));
    await rpcResult(await POST(mcpRequest(rpc("tools/list", undefined, 2), { token })));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe("/api/mcp — every method is authenticated", () => {
  it("answers an unauthenticated GET and DELETE with 401, not 405", async () => {
    await expectUnauthorized(await GET(mcpRequest(undefined, { method: "GET" })), "no_token");
    await expectUnauthorized(await DELETE(mcpRequest(undefined, { method: "DELETE" })), "no_token");
    await expectUnauthorized(await GET(mcpRequest(undefined, { method: "GET", token: "not-a-jwt" })), "invalid_token");
  });

  it("only an authenticated GET reaches the handler, which answers 405 in stateless mode", async () => {
    const token = await accessToken(await liveGrant());
    const res = await GET(mcpRequest(undefined, { method: "GET", token }));
    expect(res.status).toBe(405);
  });

  it("exports only GET, POST and DELETE plus the route config", () => {
    expect(Object.keys(mcpRoute).sort()).toEqual(["DELETE", "GET", "POST", "dynamic", "maxDuration", "revalidate"]);
    expect(mcpRoute.dynamic).toBe("force-dynamic");
    expect(mcpRoute.maxDuration).toBe(60);
  });
});

// ── the preflight ──────────────────────────────────────────────────────────

describe("/api/mcp — the preflight runs first", () => {
  it("the kill switch answers 503 on POST and GET, even with a valid token", async () => {
    const token = await accessToken(await liveGrant());
    stubEnv({ disabled: "1" });
    const fetchSpy = vi.spyOn(h.writeClient, "fetch");
    for (const res of [
      await POST(mcpRequest(rpc("tools/list"), { token })),
      await GET(mcpRequest(undefined, { method: "GET", token })),
      await POST(mcpRequest(rpc("tools/list"))),
    ]) {
      expect(res.status).toBe(503);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("www-authenticate")).toBeNull();
      expect(await res.json()).toEqual({ error: "temporarily_unavailable" });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(h.getMemberAccess).not.toHaveBeenCalled();
  });

  it("a non-canonical host answers 404, even with a valid token", async () => {
    const token = await accessToken(await liveGrant());
    for (const host of [PRODUCTION_HOST, "owt-backstage-abc123.vercel.app", "localhost:3000"]) {
      const res = await POST(mcpRequest(rpc("tools/list"), { token, host }));
      expect(res.status).toBe(404);
      expect(res.headers.get("www-authenticate")).toBeNull();
      expect(await res.json()).toEqual({ error: "not_found" });
    }
  });

  it("a missing or short signing secret answers 503", async () => {
    stubEnv({ secret: "short" });
    const res = await POST(mcpRequest(rpc("tools/list")));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "temporarily_unavailable" });
  });
});

// ── an authenticated request ───────────────────────────────────────────────

describe("/api/mcp — a valid token reaches the MCP server", () => {
  it("initialize reports owt-backstage at the deployed commit", async () => {
    const token = await accessToken(await liveGrant());
    const result = await rpcResult(await POST(mcpRequest(INITIALIZE, { token })));
    expect(result.protocolVersion).toBe(LEGACY_PROTOCOL);
    expect(result.serverInfo).toMatchObject({ name: "owt-backstage", version: VERSION });
    // Tools, but no list-changed notifications: nothing here holds a stream open.
    expect(result.capabilities).toMatchObject({ tools: { listChanged: false } });
  });

  it("tools/list shows exactly the fifty-four tools — ping, the ten reads, the four writes, the two month tools, the three proposal-editor tools, the six saved-month tools, the three delete tools, the five conversation tools, the five Kids tools, the two proposal-decision tools, the four song tools, then the seven people tools, then the two rule tools — each with its own annotations (I14), strict (I13), described in Spanish", async () => {
    const token = await accessToken(await liveGrant());
    const result = await rpcResult(await POST(mcpRequest(rpc("tools/list"), { token })));
    const tools = result.tools as Record<string, unknown>[];
    // EXPECTED_TOOLS is the dev-smoke script's own pinned list — imported, not
    // re-derived from this very `tools/list` result, so a drift between the
    // route's registration and the script's expectation fails HERE.
    expect(tools.map((t) => t.name)).toEqual(EXPECTED_TOOLS);
    const group = (names: readonly string[]) => {
      const at = EXPECTED_TOOLS.indexOf(names[0]!);
      return tools.slice(at, at + names.length).map((t) => t.name);
    };
    expect(group(ADMIN_READ_TOOL_NAMES)).toEqual(ADMIN_READ_TOOL_NAMES);
    expect(group(WRITE_TOOL_NAMES)).toEqual(WRITE_TOOL_NAMES);
    expect(group(MONTH_TOOL_NAMES)).toEqual(MONTH_TOOL_NAMES);
    expect(group(EDITOR_TOOL_NAMES)).toEqual(EDITOR_TOOL_NAMES);
    expect(group(SERVICE_EDITOR_TOOL_NAMES)).toEqual(SERVICE_EDITOR_TOOL_NAMES);
    expect(group(SERVICE_DELETE_TOOL_NAMES)).toEqual(SERVICE_DELETE_TOOL_NAMES);
    expect(group(SERVICE_MESSAGE_TOOL_NAMES)).toEqual(SERVICE_MESSAGE_TOOL_NAMES);
    expect(group(KIDS_TOOL_NAMES)).toEqual(KIDS_TOOL_NAMES);
    expect(group(PROPOSAL_REVIEW_TOOL_NAMES)).toEqual(PROPOSAL_REVIEW_TOOL_NAMES);
    expect(group(SONG_TOOL_NAMES)).toEqual(SONG_TOOL_NAMES);
    expect(group(MEMBER_TOOL_NAMES)).toEqual(MEMBER_TOOL_NAMES);
    expect(group(RULE_TOOL_NAMES)).toEqual(RULE_TOOL_NAMES);
    expect(EXPECTED_TOOLS).toHaveLength(54);
    // The same per-tool annotations the smoke checks on dev. Written out here as
    // well, so a change to the smoke's own map cannot quietly redefine what a
    // read or a destructive write declares.
    for (const tool of tools) {
      const name = String(tool.name);
      const write = (WRITE_TOOL_NAMES as string[]).includes(name) || name === "apply_schedule" || ["save_service_edits", "save_service_edits_app", "copy_instruments", "create_service", "delete_services", "delete_services_app", "send_service_message", "edit_service_message", "set_pastor_message", "set_team_message", "save_kids_sundays", "save_kids_pair", "set_kids_absences", "review_setlist_proposal", "save_song_edits", "create_song", "save_member_changes", "create_members", "set_member_access", "save_rule_edits"].includes(name);
      expect(tool.annotations, name).toEqual(
        name === "solve_month" || name === "save_proposal_edits" || name === "revise_proposal"
          ? { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
          : write
            ? { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }
            : { readOnlyHint: true, openWorldHint: false },
      );
      expect(tool.annotations, name).toEqual(expectedAnnotations(name));
      expect(tool.inputSchema, name).toMatchObject({ type: "object", additionalProperties: false });
    }
    const [ping, getService, listServices, searchSongs, getSong, getMemberAvailability, getParticipation, listProposals] =
      tools;
    // `search_songs` names no calendar day: only the time-aware tools state the zone.
    for (const tool of [ping!, getService!, listServices!, getSong!, getMemberAvailability!, getParticipation!, listProposals!]) {
      expect(tool.description, String(tool.name)).toMatch(/America\/Mexico_City/);
    }
    // `toolsVersion` (ADR-0069) rides on every model-visible tool; `argsOf` lists a tool's own arguments.
    const argsOf = (tool: Record<string, unknown>) =>
      Object.keys((tool.inputSchema as { properties: object }).properties).filter((key) => key !== TOOLS_VERSION_ARG);
    expect(argsOf(ping!)).toEqual([]);
    expect(ping!.title).toMatch(/conexión/i);
    expect(argsOf(getService!).sort()).toEqual([
      "date",
      "kind",
      "name",
      "serviceId",
    ]);
    expect(argsOf(listServices!)).toEqual(["month"]);
    expect(argsOf(searchSongs!).sort()).toEqual([
      "limit",
      "query",
      "tags",
    ]);
    // `full` (S3) is the MCP-only flag: the in-app assistant's schema refuses it (`adminChatViews.test.ts`).
    expect(argsOf(getSong!).sort()).toEqual(["full", "slug", "songId"]);
    expect(argsOf(getMemberAvailability!).sort()).toEqual([
      "memberId",
      "month",
      "name",
    ]);
    expect(argsOf(getParticipation!)).toEqual(["month"]);
    expect(argsOf(listProposals!).sort()).toEqual([
      "month",
      "serviceId",
    ]);
    for (const tool of [getService!, listServices!]) expect(tool.description).toMatch(/SIN CAMBIOS/);
    expect(getSong!.description).toMatch(/especiales NO cuentan/);
    expect(getMemberAvailability!.description).toMatch(/SOLO al equipo de alabanza/);
    expect(getParticipation!.description).toMatch(/borradores incluidos/);
    expect(listProposals!.description).toMatch(/truncated/);
    expect(listProposals!.description).toMatch(/leído/);
    // The reads that hand out observations name the writes that take them.
    for (const tool of [getService!, listServices!]) {
      for (const write of WRITE_TOOL_NAMES) expect(tool.description, `${tool.name} → ${write}`).toContain(write);
    }
  });

  it("describes every write tool with I7's rule and its notification audience, in Spanish", async () => {
    const token = await accessToken(await liveGrant());
    const result = await rpcResult(await POST(mcpRequest(rpc("tools/list"), { token })));
    const byName = new Map((result.tools as Record<string, unknown>[]).map((t) => [String(t.name), t]));
    const descriptionOf = (name: string) => String(byName.get(name)!.description);
    for (const name of WRITE_TOOL_NAMES) {
      // Pass the observations unchanged, never build them, re-read after any refusal or unknown outcome.
      expect(descriptionOf(name), name).toMatch(/SIN CAMBIOS/);
      expect(descriptionOf(name), name).toMatch(/nunca las construyas a mano/);
      expect(descriptionOf(name), name).toContain(WRITE_REREAD_RULE);
    }
    // The notification audience of each.
    expect(descriptionOf("unpublish_service")).toMatch(/No notifica a nadie/);
    expect(descriptionOf("publish_service")).toMatch(/«Nuevo servicio asignado»/);
    expect(descriptionOf("publish_service")).toMatch(/«Setlist listo»/);
    expect(descriptionOf("swap_assignment")).toMatch(/«Servicio actualizado»/);
    expect(descriptionOf("edit_setlist")).toMatch(/«Setlist de la semana»/);
    for (const name of ["swap_assignment", "edit_setlist"]) {
      expect(descriptionOf(name), name).toMatch(/un borrador no avisa a nadie/);
    }
    // edit_setlist names both observations it needs, and refuses what /admin will not open.
    expect(descriptionOf("edit_setlist")).toContain("roleRev (observations.roleRev)");
    expect(descriptionOf("edit_setlist")).toContain("observed (observations.setlist)");
    expect(descriptionOf("edit_setlist")).toContain("Rechaza cualquier setlist que /admin no abriría");
    // swap_assignment swaps only what the planner would.
    expect(descriptionOf("swap_assignment")).toContain("Solo intercambia dos servicios del MISMO mes que el planner");
    // publish_service exposes no override.
    expect(descriptionOf("publish_service")).toContain("no acepta ningún modo de forzar");
  });

  it("advertises the write tools' bounds up front in their JSON Schema (P3-R24)", async () => {
    const token = await accessToken(await liveGrant());
    const result = await rpcResult(await POST(mcpRequest(rpc("tools/list"), { token })));
    const tools = result.tools as { name: string; inputSchema: { properties: Record<string, Record<string, unknown>> } }[];
    const schemaOf = (name: string) => tools.find((t) => t.name === name)!.inputSchema;
    // More than 60 rows, a key over 24 characters and three leaders are visible
    // to the client before it calls, and refused by the SDK before the handler.
    const rows = schemaOf("edit_setlist").properties.rows!;
    expect(rows).toMatchObject({ type: "array", maxItems: 60 });
    expect(JSON.stringify(rows)).toContain('"maxLength":24');
    expect(JSON.stringify(rows)).toContain('"maxItems":2');
    expect(schemaOf("swap_assignment").properties.services).toMatchObject({ type: "array", minItems: 2, maxItems: 2 });
    expect(schemaOf("swap_assignment").properties.kind).toMatchObject({ enum: ["section", "team"] });
    for (const name of ["publish_service", "unpublish_service"]) {
      expect(Object.keys(schemaOf(name).properties).sort(), name).toEqual(["rev", "serviceId", TOOLS_VERSION_ARG]);
    }
  });

  it("refuses an unknown extra argument to EVERY tool, reads and writes alike (I13), never reaching a read", async () => {
    const token = await accessToken(await liveGrant());
    const list = await rpcResult(await POST(mcpRequest(rpc("tools/list"), { token })));
    const names = (list.tools as { name: string }[]).map((t) => t.name);
    expect(names).toHaveLength(EXPECTED_TOOLS.length);
    for (const name of names) {
      const result = await rpcResult(
        await POST(mcpRequest(rpc("tools/call", { name, arguments: { extra: "x" } }), { token })),
      );
      expect(result.isError, name).toBe(true);
    }
    expect(h.operationalFetch).not.toHaveBeenCalled();
    expect(h.rawFetch).not.toHaveBeenCalled();
    for (const fn of Object.values(h.domain)) expect(fn).not.toHaveBeenCalled();
  });

  it("tools/call ping returns { ok, server, version, now } with now in Mexico City time", async () => {
    const token = await accessToken(await liveGrant());
    const before = Date.now();
    const result = await rpcResult(
      await POST(mcpRequest(rpc("tools/call", { name: "ping", arguments: { toolsVersion: TOOL_LIST_VERSION } }), { token })),
    );
    const after = Date.now();

    expect(result.isError).toBeFalsy();
    const content = result.content as { type: string; text: string }[];
    expect(content).toHaveLength(1);
    expect(content[0]!.type).toBe("text");
    const payload = JSON.parse(content[0]!.text) as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(["now", "ok", "server", "version"]);
    expect(payload).toMatchObject({ ok: true, server: "owt-backstage", version: VERSION });
    expect(result.structuredContent).toEqual(payload);

    // `now`: ISO-8601 with an explicit offset, the instant of the call…
    const now = payload.now as string;
    expect(now).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
    const instant = Date.parse(now);
    expect(instant).toBeGreaterThanOrEqual(Math.floor(before / 1000) * 1000);
    expect(instant).toBeLessThanOrEqual(after);
    // …whose offset is Mexico City's at that instant, by an independent computation…
    const zone = new Intl.DateTimeFormat("en-US", { timeZone: "America/Mexico_City", timeZoneName: "longOffset" })
      .formatToParts(new Date(instant))
      .find((part) => part.type === "timeZoneName")!.value;
    expect("GMT" + now.slice(19)).toBe(zone === "GMT" ? "GMT+00:00" : zone);
    // …and whose wall clock is Mexico City's.
    expect(now.slice(0, 19).replace("T", " ")).toBe(
      new Date(instant).toLocaleString("sv", { timeZone: "America/Mexico_City" }),
    );
  });

  describe("the tool list's version (ADR-0069)", () => {
    const callPing = async (args?: Record<string, unknown>) => {
      const token = await accessToken(await liveGrant());
      const params = args === undefined ? { name: "ping" } : { name: "ping", arguments: args };
      return rpcResult(await POST(mcpRequest(rpc("tools/call", params), { token })));
    };
    const texts = (result: Record<string, unknown>) => (result.content as { text: string }[]).map((c) => c.text);

    it("every model-visible tool asks for the current digest; the card's twins do not carry it", async () => {
      const token = await accessToken(await liveGrant());
      const result = await rpcResult(await POST(mcpRequest(rpc("tools/list"), { token })));
      const tools = result.tools as { name: string; inputSchema: { properties: Record<string, { description?: string }> }; _meta?: { ui?: { visibility?: string[] } } }[];
      expect(TOOL_LIST_VERSION).toMatch(/^[0-9a-f]{8}$/);
      for (const tool of tools) {
        const arg = tool.inputSchema.properties[TOOLS_VERSION_ARG];
        if (tool._meta?.ui?.visibility?.includes("app") && !tool._meta.ui.visibility.includes("model")) {
          expect(arg, tool.name).toBeUndefined();
        } else {
          expect(arg?.description, tool.name).toContain(`"${TOOL_LIST_VERSION}"`);
          expect((tool.inputSchema as { required?: string[] }).required ?? [], tool.name).not.toContain(TOOLS_VERSION_ARG);
        }
      }
      expect(tools.some((t) => t.inputSchema.properties[TOOLS_VERSION_ARG] === undefined)).toBe(true);
    });

    it("the card's save twin takes the chat's save schema, without the version, and is destructive (ADR-0066 addendum)", async () => {
      const token = await accessToken(await liveGrant());
      const result = await rpcResult(await POST(mcpRequest(rpc("tools/list"), { token })));
      const tools = result.tools as { name: string; inputSchema: { properties: Record<string, unknown>; required?: string[] }; annotations?: unknown; _meta?: unknown }[];
      const chat = tools.find((t) => t.name === "save_service_edits")!;
      const card = tools.find((t) => t.name === "save_service_edits_app")!;
      const { [TOOLS_VERSION_ARG]: version, ...chatProperties } = chat.inputSchema.properties;
      expect(version).toBeDefined();
      expect(card.inputSchema.properties).toEqual(chatProperties);
      expect(card.inputSchema.required).toEqual(chat.inputSchema.required);
      expect(card.annotations).toEqual(chat.annotations);
      expect(card._meta).toEqual({ ui: { resourceUri: PROPOSAL_CARD_URI, visibility: ["app"] } });
    });

    it("the card's delete twin takes the chat's delete schema, without the version, and is destructive (phase 2, D8)", async () => {
      const token = await accessToken(await liveGrant());
      const result = await rpcResult(await POST(mcpRequest(rpc("tools/list"), { token })));
      const tools = result.tools as { name: string; inputSchema: { properties: Record<string, unknown>; required?: string[] }; annotations?: unknown; _meta?: unknown }[];
      const chat = tools.find((t) => t.name === "delete_services")!;
      const card = tools.find((t) => t.name === "delete_services_app")!;
      const { [TOOLS_VERSION_ARG]: version, ...chatProperties } = chat.inputSchema.properties;
      expect(version).toBeDefined();
      expect(card.inputSchema.properties).toEqual(chatProperties);
      expect(Object.keys(chatProperties).sort()).toEqual(["deletes", "month", "token"]);
      expect(card.inputSchema.required).toEqual(chat.inputSchema.required);
      expect(card.annotations).toEqual(chat.annotations);
      expect(chat.annotations).toEqual({ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false });
      expect(chat._meta).toBeUndefined();
      expect(card._meta).toEqual({ ui: { resourceUri: PROPOSAL_CARD_URI, visibility: ["app"] } });
      // The check is model-visible and read-only, and opens no card (its answer is text).
      const check = tools.find((t) => t.name === "check_service_deletes")!;
      expect(check.annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
      expect(check._meta).toBeUndefined();
    });

    it("a current caller gets the tool's answer alone", async () => {
      const result = await callPing({ toolsVersion: TOOL_LIST_VERSION });
      expect(result.isError).toBeFalsy();
      expect(texts(result)).toHaveLength(1);
    });

    it("a caller with no version, or another one, still gets the answer, plus the refresh note last", async () => {
      for (const args of [undefined, {}, { toolsVersion: "00000000" }]) {
        const result = await callPing(args);
        expect(result.isError, JSON.stringify(args)).toBeFalsy();
        const [answer, note, ...rest] = texts(result);
        expect(JSON.parse(answer!)).toMatchObject({ ok: true });
        expect(note).toBe(STALE_TOOL_LIST_NOTE);
        expect(rest).toEqual([]);
        // The note is a block for the model only (the card also drops it by prefix); structuredContent is untouched.
        expect((result.content as { annotations?: unknown }[])[1]!.annotations).toEqual({ audience: ["assistant"] });
        expect(result.structuredContent).toEqual(JSON.parse(answer!));
      }
    });

    it("an old copy's arguments the schema refuses: the refusal carries the note; a current caller's does not", async () => {
      const stale = await callPing({ extra: "x" });
      expect(stale.isError).toBe(true);
      expect(texts(stale).join("\n")).toContain(STALE_TOOL_LIST_NOTE);
      const current = await callPing({ extra: "x", toolsVersion: TOOL_LIST_VERSION });
      expect(current.isError).toBe(true);
      expect(texts(current).join("\n")).not.toContain(STALE_TOOL_LIST_NOTE);
    });

    it("the digest is taken over exactly the tools the route serves", async () => {
      const { recordToolList } = await import("@/app/mcp/toolListVersion");
      const { registerAllTools } = await import("@/app/mcp/toolList");
      const token = await accessToken(await liveGrant());
      const result = await rpcResult(await POST(mcpRequest(rpc("tools/list"), { token })));
      const served = (result.tools as { name: string }[]).map((t) => t.name);
      expect(recordToolList((server) => registerAllTools(server, { version: "", scope: "full" })).map((t) => t.name)).toEqual(served);
    });

    it("the digest covers what a client caches, and ignores the deployment's commit", async () => {
      const { toolListDigest } = await import("@/app/mcp/toolListVersion");
      const { registerAllTools } = await import("@/app/mcp/toolList");
      expect(toolListDigest((server) => registerAllTools(server, { version: "abc1234", scope: "full" }))).toBe(TOOL_LIST_VERSION);
      const renamed = toolListDigest((server) => {
        const register = server.registerTool.bind(server) as (name: string, config: { description?: string }, cb: unknown) => unknown;
        (server as unknown as { registerTool: typeof register }).registerTool = (name, config, cb) =>
          register(name, name === "ping" ? { ...config, description: `${config.description} ` } : config, cb);
        registerAllTools(server, { version: "", scope: "full" });
      });
      expect(renamed).not.toBe(TOOL_LIST_VERSION);
    });
  });

  it("tools/call ping without an arguments member is the same call", async () => {
    const token = await accessToken(await liveGrant());
    const result = await rpcResult(await POST(mcpRequest(rpc("tools/call", { name: "ping" }), { token })));
    expect(result.isError).toBeFalsy();
  });

  it("the month tools receive the caller's identity: an unknown handle is «not found», never «no principal» (D10)", async () => {
    // `principalOf` needs the grant's `sub` and `resource` as a URL from the `authInfo` the route
    // builds. Every month-tool suite injects the principal; this proves the registered path keeps it.
    const token = await accessToken(await liveGrant());
    const result = await rpcResult(await POST(mcpRequest(
      rpc("tools/call", { name: "apply_schedule", arguments: { proposal: "0123456789abcdefghjkmnpqrs" } }), { token },
    )));
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ code: "not_found", detail: "proposal" });
    expect(JSON.stringify(result)).not.toContain("no_principal");
  });

  it("refuses any argument to ping as a tool error (I13)", async () => {
    const token = await accessToken(await liveGrant());
    const result = await rpcResult(
      await POST(mcpRequest(rpc("tools/call", { name: "ping", arguments: { extra: "x" } }), { token })),
    );
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(JSON.stringify(result.content)).not.toMatch(/owt-backstage|"ok"/);
  });

  it("accepts the Bearer scheme case-insensitively", async () => {
    const token = await accessToken(await liveGrant());
    for (const scheme of ["bearer", "BEARER", "BeArEr"]) {
      await rpcResult(await POST(mcpRequest(rpc("tools/list"), { authorization: `${scheme} ${token}` })));
    }
  });

  it("forwards a copy WITHOUT Authorization that carries the verified principal, never the raw token", async () => {
    const grantId = await liveGrant();
    const token = await accessToken(grantId);
    const request = mcpRequest(rpc("tools/list"), {
      token,
      headers: { ...CREDENTIAL_HEADERS, "mcp-param-region": "mx", "x-unlisted": "dropped" },
    });
    // The body really moved to the copy: the handler parsed it and answered.
    const result = await rpcResult(await POST(request));
    expect(result.tools).toHaveLength(EXPECTED_TOOLS.length);

    expect(h.forwarded).toHaveLength(1);
    const forwarded = h.forwarded[0]!;
    expect(forwarded).not.toBe(request);
    expect(forwarded.headers.get("authorization")).toBeNull();
    // Positive control: the caller's request did carry the header.
    expect(request.headers.get("authorization")).toBe(`Bearer ${token}`);
    // An ALLOWLIST, not a deny-list: exactly the headers the SDK reads survive
    // the copy (an `Mcp-Param-*` one included); the session cookie, Vercel's
    // bypass header and anything unlisted do not reach the MCP server.
    expect([...forwarded.headers.keys()].sort()).toEqual([
      "accept",
      "content-type",
      "host",
      "mcp-param-region",
      "mcp-protocol-version",
    ]);
    expect(request.headers.get("cookie")).toBe(CREDENTIAL_HEADERS.cookie);
    // Everything else the SDK routes on survives the copy.
    expect(forwarded.method).toBe("POST");
    expect(forwarded.headers.get("content-type")).toBe("application/json");
    expect(forwarded.headers.get("accept")).toBe("application/json, text/event-stream");
    expect(forwarded.headers.get("mcp-protocol-version")).toBe(LEGACY_PROTOCOL);
    // The principal rides on the copy only; the caller's request is never touched.
    expect(request.auth).toBeUndefined();

    const auth = forwarded.auth;
    expect(auth).toBeDefined();
    expect(auth!.clientId).toBe(clientHashOf(CLIENT_ID));
    expect(auth!.scopes).toEqual([]);
    expect(auth!.extra).toEqual({ sub: MEMBER, grantId, tier: "full" });
    expect(auth!.resource?.href).toBe(resourceFor(PREVIEW_ORIGIN));
    expect(auth!.resourceMetadataUrl).toBe(METADATA_URL);
    expect(typeof auth!.expiresAt).toBe("number");
    expect(auth!.token).not.toBe(token);
    expect(JSON.stringify(auth)).not.toContain(token);
  });

  it("a tool sees no Authorization, Cookie or bypass header, only the principal — on both protocol eras", async () => {
    h.probe.enabled = true;
    const grantId = await liveGrant();
    const token = await accessToken(grantId);
    const legacy = await rpcResult(
      await POST(
        mcpRequest(rpc("tools/call", { name: "probe", arguments: {} }), { token, headers: CREDENTIAL_HEADERS }),
      ),
    );
    const modern = await modernResult(
      await POST(
        modernRequest(
          "tools/call",
          { name: "probe", arguments: {} },
          { token, name: "probe", headers: CREDENTIAL_HEADERS },
        ),
      ),
    );
    // What each era's SDK path needs to route the call must still reach it.
    const required = {
      legacy: {
        host: PREVIEW_HOST,
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-protocol-version": LEGACY_PROTOCOL,
      },
      modern: {
        host: PREVIEW_HOST,
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-protocol-version": MODERN_PROTOCOL,
        "mcp-method": "tools/call",
        "mcp-name": "probe",
      },
    };
    for (const [era, result] of [["legacy", legacy], ["modern", modern]] as const) {
      expect(result.isError, era).toBeFalsy();
      const text = (result.content as { text: string }[])[0]!.text;
      expect(text, era).not.toContain(token);
      for (const value of Object.values(CREDENTIAL_HEADERS)) expect(text, era).not.toContain(value);
      const seen = JSON.parse(text) as { headers: Record<string, string>; authInfo: Record<string, unknown> | null };
      expect(seen.headers.authorization, era).toBeUndefined();
      expect(seen.headers.cookie, era).toBeUndefined();
      expect(seen.headers["x-vercel-protection-bypass"], era).toBeUndefined();
      expect(seen.headers, era).toMatchObject(required[era]);
      expect(seen.authInfo, era).toMatchObject({ clientId: clientHashOf(CLIENT_ID), extra: { sub: MEMBER, grantId } });
    }
  });

  it("serves a streamed body inside a NextRequest (what Next hands the route) through the copy", async () => {
    const { NextRequest } = await import("next/server");
    const token = await accessToken(await liveGrant());
    const bytes = new TextEncoder().encode(JSON.stringify(rpc("tools/call", { name: "ping" })));
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 10));
        controller.enqueue(bytes.slice(10));
        controller.close();
      },
    });
    const request = new NextRequest("https://ignored.example/api/mcp", {
      method: "POST",
      headers: {
        host: PREVIEW_HOST,
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-protocol-version": LEGACY_PROTOCOL,
        authorization: `Bearer ${token}`,
      },
      body,
      duplex: "half",
    } as ConstructorParameters<typeof NextRequest>[1]);
    const result = await rpcResult(await POST(request));
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ ok: true, server: "owt-backstage" });
    expect(h.forwarded[0]!.headers.get("authorization")).toBeNull();
  });

  it("logs nothing on success", async () => {
    const token = await accessToken(await liveGrant());
    await rpcResult(await POST(mcpRequest(rpc("tools/call", { name: "ping" }), { token })));
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  });
});

// ── the service read tools (P1 step 4) ──────────────────────────────────────

describe("/api/mcp — get_service and list_services, end to end", () => {
  beforeEach(() => {
    // 23:30 on 2026-09-30 in Mexico City: already October 1 in UTC.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(FROZEN_EVENING));
    const responder = scopedResponder(readToolStore());
    h.operationalFetch.mockImplementation(responder.operational);
    h.rawFetch.mockImplementation(responder.raw);
  });

  afterEach(() => {
    vi.useRealTimers();
    h.operationalFetch.mockReset();
    h.rawFetch.mockReset();
  });

  function payloadOf(result: Record<string, unknown>): { text: string; payload: Record<string, unknown> } {
    expect(result.isError).toBeFalsy();
    const content = result.content as { type: string; text: string }[];
    expect(content).toHaveLength(1);
    const payload = JSON.parse(content[0]!.text) as Record<string, unknown>;
    expect(result.structuredContent).toEqual(payload);
    return { text: content[0]!.text, payload };
  }

  it("tools/call get_service {} answers the next service in Mexico City, drafts included, with its observations", async () => {
    const token = await accessToken(await liveGrant());
    const result = await rpcResult(
      await POST(mcpRequest(rpc("tools/call", { name: "get_service", arguments: { toolsVersion: TOOL_LIST_VERSION } }), { token })),
    );
    const { text, payload } = payloadOf(result);
    expect(payload).toMatchObject({
      serviceId: "role-sp-0930-a",
      kind: "special",
      date: "2026-09-30",
      name: "Oración",
      time: "07:00",
      published: "draft",
      publishedRaw: false,
      sameDayOthers: [{ serviceId: "role-sp-0930-b", kind: "special", date: "2026-09-30", name: "Vigilia", time: "21:00" }],
    });
    expect(payload.observations).toEqual({
      roleId: "role-sp-0930-a",
      roleRev: "role-sp-0930-a-rev",
      seatItemKeys: { Lead: ["l1"], BGVs: ["b1"], Chorus: [], instruments: [], foh_team: [] },
      setlist: { state: "single", id: "role-sp-0930-a", rev: "role-sp-0930-a-rev", rowKeys: ["r1"] },
    });
    // Names and titles reach a text-only client too.
    for (const name of ["Anel", "Kiki", "Cuán grande es Él"]) expect(text).toContain(name);
  });

  it("tools/call list_services {} lists the Mexico City month, not UTC's", async () => {
    const token = await accessToken(await liveGrant());
    const result = await rpcResult(
      await POST(mcpRequest(rpc("tools/call", { name: "list_services", arguments: { toolsVersion: TOOL_LIST_VERSION } }), { token })),
    );
    const { payload } = payloadOf(result);
    expect(payload.month).toBe("2026-09");
    expect((payload.services as { serviceId: string }[]).map((s) => s.serviceId)).toEqual([
      "role-sun-0927",
      "role-sp-0930-a",
      "role-sp-0930-b",
    ]);
  });

  it("refuses an unknown argument to either tool as a tool error (I13)", async () => {
    const token = await accessToken(await liveGrant());
    for (const name of ["get_service", "list_services"]) {
      const result = await rpcResult(
        await POST(mcpRequest(rpc("tools/call", { name, arguments: { extra: "x" } }), { token })),
      );
      expect(result.isError, name).toBe(true);
    }
    expect(h.operationalFetch).not.toHaveBeenCalled();
  });
});

// ── the song read tools (P1 step 5) ──────────────────────────────────────────

describe("/api/mcp — search_songs and get_song, end to end", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(FROZEN_EVENING));
    const responder = songResponder();
    h.operationalFetch.mockImplementation(responder.fetch);
  });

  afterEach(() => {
    vi.useRealTimers();
    h.operationalFetch.mockReset();
  });

  it("tools/call search_songs finds a song by title, accent-insensitive, never a drafts.* copy", async () => {
    const token = await accessToken(await liveGrant());
    const result = await rpcResult(
      await POST(mcpRequest(rpc("tools/call", { name: "search_songs", arguments: { query: "cancion" } }), { token })),
    );
    expect(result.isError).toBeFalsy();
    const content = result.content as { type: string; text: string }[];
    const payload = JSON.parse(content[0]!.text) as { songs: { id: string }[] };
    expect(payload.songs.map((s) => s.id)).toContain("song-cancion");
    expect(payload.songs.some((s) => s.id === "drafts.song-ghost")).toBe(false);
  });

  it("tools/call get_song answers the declared field set, with no waveform data anywhere", async () => {
    const token = await accessToken(await liveGrant());
    const result = await rpcResult(
      await POST(mcpRequest(rpc("tools/call", { name: "get_song", arguments: { songId: "song-1" } }), { token })),
    );
    expect(result.isError).toBeFalsy();
    const content = result.content as { type: string; text: string }[];
    const payload = JSON.parse(content[0]!.text) as Record<string, unknown>;
    expect(payload.title).toBe("Grande es tu fidelidad");
    expect(payload.lyrics).toBe("hidden_by_chart");
    expect((payload.playHistory as { date: string }[]).length).toBeGreaterThan(0);
    expect(content[0]!.text).not.toContain("peaks");
    expect(result.structuredContent).toEqual(payload);
  });

  it("refuses an unknown argument to either tool as a tool error (I13)", async () => {
    const token = await accessToken(await liveGrant());
    for (const name of ["search_songs", "get_song"]) {
      const result = await rpcResult(
        await POST(mcpRequest(rpc("tools/call", { name, arguments: { extra: "x" } }), { token })),
      );
      expect(result.isError, name).toBe(true);
    }
    expect(h.operationalFetch).not.toHaveBeenCalled();
  });
});

// ── the member/participation read tools (P1 step 6) ──────────────────────────

describe("/api/mcp — get_member_availability and get_participation, end to end", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(FROZEN_EVENING));
  });

  afterEach(() => {
    vi.useRealTimers();
    h.operationalFetch.mockReset();
    h.rawFetch.mockReset();
  });

  it("tools/call get_member_availability {} lists the worship team, excluding a kids-only member (I5)", async () => {
    const responder = memberResponder();
    h.operationalFetch.mockImplementation(responder.fetch);
    const token = await accessToken(await liveGrant());
    const result = await rpcResult(
      await POST(mcpRequest(rpc("tools/call", { name: "get_member_availability", arguments: {} }), { token })),
    );
    expect(result.isError).toBeFalsy();
    const content = result.content as { type: string; text: string }[];
    const payload = JSON.parse(content[0]!.text) as { month: string; members: { memberId: string }[] };
    expect(payload.month).toBe("2026-09");
    expect(payload.members.map((m) => m.memberId)).not.toContain("mem-kiki");
    expect(result.structuredContent).toEqual(payload);
  });

  it("tools/call get_participation {} counts a special's voice seats as especial, drafts included", async () => {
    const responder = scopedResponder(readToolStore());
    h.operationalFetch.mockImplementation(responder.operational);
    h.rawFetch.mockImplementation(responder.raw);
    const token = await accessToken(await liveGrant());
    const result = await rpcResult(
      await POST(mcpRequest(rpc("tools/call", { name: "get_participation", arguments: {} }), { token })),
    );
    expect(result.isError).toBeFalsy();
    const content = result.content as { type: string; text: string }[];
    const payload = JSON.parse(content[0]!.text) as { month: string; members: { memberId: string; especial: number }[] };
    expect(payload.month).toBe("2026-09");
    expect(payload.members.find((m) => m.memberId === "mem-kiki")?.especial).toBe(1);
    expect(result.structuredContent).toEqual(payload);
  });

  it("refuses an unknown argument to either tool as a tool error (I13)", async () => {
    const responder = memberResponder();
    h.operationalFetch.mockImplementation(responder.fetch);
    const token = await accessToken(await liveGrant());
    for (const name of ["get_member_availability", "get_participation"]) {
      const result = await rpcResult(
        await POST(mcpRequest(rpc("tools/call", { name, arguments: { extra: "x" } }), { token })),
      );
      expect(result.isError, name).toBe(true);
    }
    expect(h.operationalFetch).not.toHaveBeenCalled();
  });
});

// ── the proposal read tool (P1 step 7) ────────────────────────────────────────

describe("/api/mcp — list_proposals, end to end", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(FROZEN_EVENING));
    const responder = scopedResponder(readToolStore());
    h.operationalFetch.mockImplementation(responder.operational);
    h.rawFetch.mockImplementation(responder.raw);
  });

  afterEach(() => {
    vi.useRealTimers();
    h.operationalFetch.mockReset();
    h.rawFetch.mockReset();
  });

  it("tools/call list_proposals { month } links a weekend proposal to its role and reports an unresolvable one as null, never dropping it", async () => {
    const token = await accessToken(await liveGrant());
    const result = await rpcResult(
      await POST(mcpRequest(rpc("tools/call", { name: "list_proposals", arguments: { month: "2026-10" } }), { token })),
    );
    expect(result.isError).toBeFalsy();
    const content = result.content as { type: string; text: string }[];
    const payload = JSON.parse(content[0]!.text) as {
      month: string;
      proposals: { proposalId: string; serviceId: string | null }[];
    };
    expect(payload.month).toBe("2026-10");
    expect(payload.proposals.map((p) => [p.proposalId, p.serviceId])).toEqual(
      expect.arrayContaining([
        ["prop-sat-1003", "role-sat-1003"],
        ["prop-sun-1011", "role-sun-1011"],
        ["prop-orphan", null],
      ]),
    );
    expect(result.structuredContent).toEqual(payload);
  });

  it("refuses an unknown argument as a tool error (I13)", async () => {
    const token = await accessToken(await liveGrant());
    const result = await rpcResult(
      await POST(mcpRequest(rpc("tools/call", { name: "list_proposals", arguments: { extra: "x" } }), { token })),
    );
    expect(result.isError).toBe(true);
    expect(h.operationalFetch).not.toHaveBeenCalled();
  });
});

// ── the write tools, registered (P3 step 12, ruling P3-R24) ─────────────────
//
// Once registered, the SDK validates a tool's `inputSchema` BEFORE its handler
// runs, so a shape error never reaches the tool's own Spanish `shapeRefusal`
// (that stays as the defence for a direct call, which every tool suite makes).
// One schema-invalid call per write, through the real route: an error result
// carrying the SDK's own validation text, and nothing downstream — no domain
// call, no read, no write to the dataset.

describe("/api/mcp — a schema-invalid write is refused by the SDK before its handler (P3-R24)", () => {
  const SDK_PREFIX = (name: string) => `Input validation error: Invalid arguments for tool ${name}:`;

  // `field` is the argument the SDK must name first: the refusal is the bound, not another shape.
  const INVALID_CALLS: { name: string; bound: string; field: string; args: Record<string, unknown> }[] = [
    {
      name: "unpublish_service",
      bound: "a rev with whitespace (isRevisionString)",
      field: "rev",
      args: { serviceId: "role-sun-1004", rev: "rev with spaces" },
    },
    {
      name: "publish_service",
      bound: "a drafts.* id (isCanonicalDocumentId)",
      field: "serviceId",
      args: { serviceId: "drafts.role-sun-1004", rev: "rev-1" },
    },
    {
      name: "swap_assignment",
      bound: "three services where exactly two are allowed",
      field: "services",
      args: {
        kind: "section",
        path: "Lead",
        services: [
          { serviceId: "role-a", rev: "rev-a" },
          { serviceId: "role-b", rev: "rev-b" },
          { serviceId: "role-c", rev: "rev-c" },
        ],
      },
    },
    {
      name: "edit_setlist",
      bound: "61 rows where 60 is the writer's limit",
      field: "rows",
      args: {
        serviceId: "role-sun-1004",
        roleRev: "rev-1",
        observed: { state: "none" },
        rows: Array.from({ length: 61 }, (_, i) => ({ songId: `song-${i}` })),
      },
    },
  ];

  it("covers exactly the four write tools", () => {
    expect(INVALID_CALLS.map((c) => c.name).sort()).toEqual([...WRITE_TOOL_NAMES].sort());
  });

  for (const { name, bound, field, args } of INVALID_CALLS) {
    it(`${name}: ${bound} — the SDK's error, zero domain calls, zero reads, zero writes`, async () => {
      const token = await accessToken(await liveGrant());
      const createsBefore = h.creates.length;
      const patchesBefore = h.patches.length;
      const result = await rpcResult(await POST(mcpRequest(rpc("tools/call", { name, arguments: args }), { token })));

      expect(result.isError).toBe(true);
      const content = result.content as { type: string; text: string }[];
      expect(content).toHaveLength(1);
      // The SDK's own text, not the handler's: the tool's `shapeRefusal` /
      // admission refusal would carry `structuredContent: { refused: true, … }`.
      expect(content[0]!.text.startsWith(`${SDK_PREFIX(name)} ${field}: `), content[0]!.text).toBe(true);
      expect(result.structuredContent).toBeUndefined();

      for (const fn of Object.values(h.domain)) expect(fn).not.toHaveBeenCalled();
      expect(h.operationalFetch).not.toHaveBeenCalled();
      expect(h.rawFetch).not.toHaveBeenCalled();
      expect(h.creates).toHaveLength(createsBefore);
      expect(h.patches).toHaveLength(patchesBefore);
    });
  }
});

// ── I13 isolation for the writes: an unrecognized key on an otherwise-valid
// call (P3-R25) ──────────────────────────────────────────────────────────────
//
// "refuses an unknown extra argument to EVERY tool" (above) sends `{ extra: "x"
// }` ALONE — no required fields at all — so for a write that refusal could just
// as well be "missing a required field" and never actually exercise `.strict()`
// itself. This isolates it: every required field present, validly shaped (the
// same bound each write's own suite treats as a passing shape), PLUS one
// property none of the four schemas declare.

describe("/api/mcp — a valid write plus one unrecognized key is refused by .strict() itself (I13, P3-R25)", () => {
  const VALID_ARGS: Record<string, Record<string, unknown>> = {
    unpublish_service: { serviceId: "role-sun-1004", rev: "rev-1" },
    publish_service: { serviceId: "role-sun-1004", rev: "rev-1" },
    swap_assignment: {
      kind: "section",
      path: "Lead",
      services: [
        { serviceId: "role-sun-1004", rev: "rev-1" },
        { serviceId: "role-sun-1005", rev: "rev-2" },
      ],
    },
    edit_setlist: {
      serviceId: "role-sun-1004",
      roleRev: "rev-1",
      observed: { state: "none" },
      rows: [],
    },
  };

  it("covers exactly the four write tools", () => {
    expect(Object.keys(VALID_ARGS).sort()).toEqual([...WRITE_TOOL_NAMES].sort());
  });

  for (const name of WRITE_TOOL_NAMES) {
    it(`${name}: a valid call plus an unrecognized key is refused for THAT reason, zero domain calls`, async () => {
      const token = await accessToken(await liveGrant());
      const args = { ...VALID_ARGS[name], extraProp: "nope", toolsVersion: TOOL_LIST_VERSION };
      const result = await rpcResult(await POST(mcpRequest(rpc("tools/call", { name, arguments: args }), { token })));

      expect(result.isError, name).toBe(true);
      const content = result.content as { type: string; text: string }[];
      expect(content).toHaveLength(1);
      // The SDK's OWN unrecognized-key text, not the field-refinement text a
      // missing/malformed required field would produce — every required field
      // here is present and validly shaped, so this is the ONLY issue zod finds.
      expect(content[0]!.text, name).toBe(
        `Input validation error: Invalid arguments for tool ${name}: Unrecognized key: "extraProp"`,
      );
      expect(result.structuredContent).toBeUndefined();

      for (const fn of Object.values(h.domain)) expect(fn).not.toHaveBeenCalled();
      expect(h.loadSwapAdmission).not.toHaveBeenCalled();
      expect(h.operationalFetch).not.toHaveBeenCalled();
      expect(h.rawFetch).not.toHaveBeenCalled();
    });
  }
});

// ── the registered path actually reaches the domain (P3-R25) ────────────────
//
// The P3-R24 suite above proves a SCHEMA-INVALID write never reaches its
// handler. It says nothing about a VALID one: nothing there proves the route
// actually WIRES a passing call through to `runWriteTool` and its `*Commit`.
// One valid-shape call per write, through the real POST, with just enough of
// its own pre-domain reads stubbed to reach `callDomain` — never the fixture
// store, which would only prove the SAME thing this file already proves for
// the read tools. Each `*Commit` is stubbed to refuse `stale_revision`, so the
// assertion is narrow: the handler was reached (the domain mock saw exactly the
// counterpart's own request-body shape), and the result is the tool's own
// Spanish refusal text — never the SDK's, and never a domain call the SDK's own
// validation should have prevented.

describe("/api/mcp — a valid write's registered path actually reaches its *Commit (P3-R25)", () => {
  afterEach(() => {
    h.operationalFetch.mockReset();
    h.rawFetch.mockReset();
  });

  const STALE_REFUSAL = { ok: false as const, ...serviceError("stale_revision") };
  const STALE_TEXT = `${STALE_COPY} ${NOTHING_WRITTEN}`;

  it("unpublish_service: reaches unpublishRoles with the counterpart's own body shape", async () => {
    h.domain.unpublishRoles.mockResolvedValueOnce(STALE_REFUSAL);
    const token = await accessToken(await liveGrant());
    const args = { serviceId: "role-sun-1004", rev: "rev-1" };
    const result = await rpcResult(await POST(mcpRequest(rpc("tools/call", { name: "unpublish_service", arguments: args }), { token })));

    expect(h.domain.unpublishRoles).toHaveBeenCalledTimes(1);
    expect(h.domain.unpublishRoles).toHaveBeenCalledWith({ roles: [{ id: args.serviceId, rev: args.rev }] });
    expect(result.isError).toBe(true);
    expect((result.content as { text: string }[])[0]!.text).toBe(STALE_TEXT);
    expect(result.structuredContent).toEqual({ refused: true, code: "stale_revision" });
  });

  it("publish_service: reaches publishReady in ready mode with the counterpart's own body shape", async () => {
    h.domain.publishReady.mockResolvedValueOnce(STALE_REFUSAL);
    const token = await accessToken(await liveGrant());
    const args = { serviceId: "role-sun-1004", rev: "rev-1" };
    const result = await rpcResult(await POST(mcpRequest(rpc("tools/call", { name: "publish_service", arguments: args }), { token })));

    expect(h.domain.publishReady).toHaveBeenCalledTimes(1);
    expect(h.domain.publishReady).toHaveBeenCalledWith({ mode: "ready", roles: [{ id: args.serviceId, rev: args.rev }] });
    expect(result.isError).toBe(true);
    expect((result.content as { text: string }[])[0]!.text).toBe(STALE_TEXT);
    expect(result.structuredContent).toEqual({ refused: true, code: "stale_revision" });
  });

  it("swap_assignment: past admission, reaches swapRoles with the counterpart's own body shape", async () => {
    h.loadSwapAdmission.mockResolvedValueOnce({ ok: true, value: [] });
    h.domain.swapRoles.mockResolvedValueOnce(STALE_REFUSAL);
    const token = await accessToken(await liveGrant());
    const args = {
      kind: "section",
      path: "Lead",
      services: [
        { serviceId: "role-sun-1004", rev: "rev-1" },
        { serviceId: "role-sun-1005", rev: "rev-2" },
      ],
    };
    const result = await rpcResult(await POST(mcpRequest(rpc("tools/call", { name: "swap_assignment", arguments: args }), { token })));

    expect(h.loadSwapAdmission).toHaveBeenCalledTimes(1);
    expect(h.loadSwapAdmission).toHaveBeenCalledWith(["role-sun-1004", "role-sun-1005"]);
    expect(h.domain.swapRoles).toHaveBeenCalledTimes(1);
    expect(h.domain.swapRoles).toHaveBeenCalledWith({
      kind: "section",
      path: "Lead",
      roles: [
        { id: "role-sun-1004", rev: "rev-1" },
        { id: "role-sun-1005", rev: "rev-2" },
      ],
    }, { actorId: "frank" });
    expect(result.isError).toBe(true);
    expect((result.content as { text: string }[])[0]!.text).toBe(STALE_TEXT);
    expect(result.structuredContent).toEqual({ refused: true, code: "stale_revision" });
  });

  it("edit_setlist: past its own pre-reads, reaches saveSetlist with the counterpart's own body shape", async () => {
    const SERVICE_ID = "role-sun-1004";
    const ROLE_REV = "rev-1";
    const WEEK = "2028-01-02";
    const ROLE_ROW = { _id: SERVICE_ID, _rev: ROLE_REV, _type: "sunday_role", week: WEEK };
    // `loadCanonicalRole` (the role) and `loadWeekendSetlistTarget` (the setlist,
    // "none" — no existing rows) both read through these same mocked Sanity
    // clients; an empty `rows`/`observed: "none"` means `loadSongTitles` and the
    // worship-night lead lookup are never reached (empty input, short-circuited),
    // so nothing else needs stubbing to get past the tool's pre-domain reads.
    h.operationalFetch.mockImplementation(async (_query: string, params: Record<string, unknown>) =>
      params?.id === SERVICE_ID ? [ROLE_ROW] : [],
    );
    h.rawFetch.mockResolvedValue([]);
    h.domain.saveSetlist.mockResolvedValueOnce(STALE_REFUSAL);
    const token = await accessToken(await liveGrant());
    const args = { serviceId: SERVICE_ID, roleRev: ROLE_REV, observed: { state: "none" }, rows: [] };
    const result = await rpcResult(await POST(mcpRequest(rpc("tools/call", { name: "edit_setlist", arguments: args }), { token })));

    expect(h.domain.saveSetlist).toHaveBeenCalledTimes(1);
    expect(h.domain.saveSetlist).toHaveBeenCalledWith({ week: WEEK, type: "sunday", observed: { state: "none" }, songs: [] });
    expect(result.isError).toBe(true);
    expect((result.content as { text: string }[])[0]!.text).toBe(STALE_TEXT);
    expect(result.structuredContent).toEqual({ refused: true, code: "stale_revision" });
  });
});

// ── the 2026-07-28 era ─────────────────────────────────────────────────────

describe("/api/mcp — the 2026-07-28 envelope, authenticated", () => {
  it("tools/call ping returns the same payload as on the 2025 path", async () => {
    const token = await accessToken(await liveGrant());
    const result = await modernResult(
      await POST(modernRequest("tools/call", { name: "ping", arguments: {} }, { token, name: "ping" })),
    );
    expect(result.isError).toBeFalsy();
    expect(result.resultType).toBe("complete");
    const content = result.content as { type: string; text: string }[];
    const payload = JSON.parse(content[0]!.text) as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(["now", "ok", "server", "version"]);
    expect(payload).toMatchObject({ ok: true, server: "owt-backstage", version: VERSION });
    expect(payload.now).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
    expect(result.structuredContent).toEqual(payload);
  });

  it("refuses an argument to ping there too", async () => {
    const token = await accessToken(await liveGrant());
    const result = await modernResult(
      await POST(modernRequest("tools/call", { name: "ping", arguments: { extra: "x" } }, { token, name: "ping" })),
    );
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
  });

  it("server/discover advertises tools without list-changed notifications", async () => {
    const token = await accessToken(await liveGrant());
    const result = await modernResult(await POST(modernRequest("server/discover", {}, { token })));
    expect(result.capabilities).toMatchObject({ tools: { listChanged: false } });
  });
});

describe("/api/mcp — no stream outlives the request that was checked (O2/O9)", () => {
  it("refuses an authenticated subscriptions/listen with a completed JSON-RPC error, never an open SSE stream", async () => {
    const token = await accessToken(await liveGrant());
    const res = await POST(
      modernRequest("subscriptions/listen", { notifications: { toolsListChanged: true } }, { token, id: 9 }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    expect(res.headers.get("content-type")).not.toMatch(/event-stream/);
    const { done, text } = await readWithin(res, 1000);
    expect(done).toBe(true);
    const message = JSON.parse(text) as { id: unknown; result?: unknown; error?: { code: number } };
    expect(message.id).toBe(9);
    expect(message.result).toBeUndefined();
    expect(message.error?.code).toBe(-32603);
  });

  it("refuses an unauthenticated subscriptions/listen before the handler", async () => {
    const res = await POST(modernRequest("subscriptions/listen", { notifications: { toolsListChanged: true } }));
    await expectUnauthorized(res, "no_token");
    expect(h.forwarded).toHaveLength(0);
  });
});

// ── failures ───────────────────────────────────────────────────────────────

describe("/api/mcp — five tool lists: who you are (live), which agent holds the grant, and what it consented to (ADR-0083 and its addendum)", () => {
  type ListedTool = { name: string; description?: string; annotations?: Record<string, unknown>; _meta?: Record<string, unknown>; inputSchema?: { properties?: Record<string, { description?: string }> } };
  async function listedTools(token: string, host?: string): Promise<ListedTool[]> {
    const result = await rpcResult(await POST(mcpRequest(rpc("tools/list"), { token, ...(host ? { host } : {}) })));
    return result.tools as ListedTool[];
  }
  async function rpcError(body: unknown, token: string): Promise<{ code: number; message: string } | undefined> {
    const message = await rpcResponse(await POST(mcpRequest(body, { token })));
    return message.error as { code: number; message: string } | undefined;
  }
  const NON_READ_TOOLS = EXPECTED_TOOLS.filter((name: string) => !READ_TIER_TOOL_NAMES.includes(name));
  /** A grant whose `createdAt` sits relative to `ADMIN_WRITES_CUTOFF` — never the clock, so the suite holds with the placeholder and the real value. */
  function grantAt(createdAt: string, client: "claude" | "chatgpt" | "loopback" = "claude"): string {
    const id = newGrantId();
    const doc = buildGrantDocument({ id, sub: MEMBER, clientId: CLIENT_ID, origin: PREVIEW_ORIGIN, client, refreshJti: "j", createdAt });
    h.docs.set(id, { ...(doc as unknown as Record<string, unknown>), _rev: "r1" } as never);
    return id;
  }
  const BEFORE_CUTOFF = new Date(Date.parse(ADMIN_WRITES_CUTOFF) - 60_000).toISOString();
  const AT_CUTOFF = ADMIN_WRITES_CUTOFF;
  const AFTER_CUTOFF = new Date(Date.parse(ADMIN_WRITES_CUTOFF) + 60_000).toISOString();

  it("the smoke's lists and the module's agree: adminRead = READ_TIER_TOOLS, admin = ADMIN_TIER_TOOLS, no-apps = minus the five app-only tools", () => {
    expect(READ_TIER_TOOL_NAMES).toEqual([...READ_TIER_TOOLS]);
    expect(ADMIN_TIER_TOOL_NAMES).toEqual([...ADMIN_TIER_TOOLS]);
    expect([...SUPER_ADMIN_ONLY_TOOL_NAMES].sort()).toEqual([...SUPER_ADMIN_ONLY_TOOLS].sort());
    expect(TOOL_LIST_SCOPES).toEqual(["full", "fullNoApps", "admin", "adminNoApps", "adminRead"]);
    // Counts are derived, never literal (phase 4 grows the full list).
    expect(EXPECTED_TOOLS_NO_APPS).toHaveLength(EXPECTED_TOOLS.length - APP_ONLY_TOOL_NAMES.length);
    expect(ADMIN_TIER_TOOLS).toHaveLength(EXPECTED_TOOLS.length - SUPER_ADMIN_ONLY_TOOLS.length);
    // None of the people tools is an admin-tier tool: «Personas sigue siendo solo tuyo».
    for (const name of MEMBER_TOOL_NAMES) expect(ADMIN_TIER_TOOL_NAMES, name).not.toContain(name);
    for (const name of KIDS_TOOL_NAMES) expect(ADMIN_TIER_TOOL_NAMES, name).not.toContain(name);
    // Nor the slice-R rule tools, nor are they read-tier: the save changes what every Auto reads,
    // and opening them to worship admins is a separate decision.
    for (const name of RULE_TOOL_NAMES) {
      expect(ADMIN_TIER_TOOL_NAMES, name).not.toContain(name);
      expect(READ_TIER_TOOL_NAMES, name).not.toContain(name);
    }
  });

  it("the classification is TOTAL: every tool of the full list is in exactly one of ADMIN_TIER_TOOLS and SUPER_ADMIN_ONLY_TOOLS", () => {
    const full = recordToolList((server) => registerAllTools(server, { version: "", scope: "full" })).map((t) => t.name);
    expect(full).toEqual(EXPECTED_TOOLS);
    const admin = new Set<string>(ADMIN_TIER_TOOLS);
    const superOnly = new Set<string>(SUPER_ADMIN_ONLY_TOOLS);
    for (const name of full) {
      // A new tool fails here until someone puts it in one of the two lists on purpose.
      expect(Number(admin.has(name)) + Number(superOnly.has(name)), name).toBe(1);
    }
    for (const name of [...admin, ...superOnly]) expect(full, name).toContain(name);
  });

  it("each scope registers exactly its list, in tools/list order", () => {
    const names = (scope: (typeof TOOL_LIST_SCOPES)[number]) =>
      recordToolList((server) => registerAllTools(server, { version: "", scope })).map((t) => t.name);
    expect(names("full")).toEqual(EXPECTED_TOOLS);
    expect(names("fullNoApps")).toEqual(EXPECTED_TOOLS_NO_APPS);
    expect(names("admin")).toEqual([...ADMIN_TIER_TOOLS]);
    expect(names("adminNoApps")).toEqual(ADMIN_TIER_TOOLS.filter((n) => !APP_ONLY_TOOL_NAMES.includes(n)));
    expect(names("adminNoApps")).toEqual(ADMIN_TIER_TOOL_NAMES_NO_APPS);
    expect(names("adminRead")).toEqual([...READ_TIER_TOOLS]);
  });

  it("the admin lists carry byte-identical definitions to the full list", () => {
    const full = new Map(recordToolList((server) => registerAllTools(server, { version: "", scope: "full" })).map((t) => [t.name, t]));
    for (const scope of ["admin", "adminNoApps", "adminRead"] as const) {
      for (const tool of recordToolList((server) => registerAllTools(server, { version: "", scope }))) {
        expect(tool, `${scope} ${tool.name}`).toEqual(full.get(tool.name));
      }
    }
  });

  it("the full digest is pinned; the five digests differ; adminRead is exactly slice A's read digest", () => {
    // Update this pin ONLY when a release changes the full list on purpose — that release sends every
    // Claude connector the refresh note. Changed on purpose 2026-11-06 (cf45d5e6, the people tools'
    // grant rule), by slice R (ADR-0084, the two rule tools), 2026-11-11/12 (per-group leadership:
    // the people tools' `groups` bound and `leaderOf`), 2026-11-12 (ADR-0087: the leads' pastor's
    // message), with slice B (every model-visible write carries PERSON_CONFIRMS_RULE), and 2026-12-23 (the
    // three Kids writes say who they notify; only the two full lists hold them), and by ADR-0106 (edit_setlist says when
    // its push leaves).
    expect(TOOL_LIST_VERSIONS.full).toBe(FULL_DIGEST_PIN);
    expect(TOOL_LIST_VERSIONS.fullNoApps).toBe(FULL_NO_APPS_DIGEST_PIN);
    expect(TOOL_LIST_VERSIONS.admin).toBe(ADMIN_DIGEST_PIN);
    expect(TOOL_LIST_VERSIONS.adminNoApps).toBe(ADMIN_NO_APPS_DIGEST_PIN);
    // A worship admin connected under slice A keeps exactly the list (and so the digest) they approved.
    expect(TOOL_LIST_VERSIONS.adminRead).toBe(SLICE_A_READ_DIGEST);
    expect(TOOL_LIST_VERSION).toBe(TOOL_LIST_VERSIONS.full);
    expect(new Set(Object.values(TOOL_LIST_VERSIONS)).size).toBe(5);
    for (const scope of TOOL_LIST_SCOPES) {
      expect(toolListDigest((server) => registerAllTools(server, { version: "x", scope })), scope).toBe(TOOL_LIST_VERSIONS[scope]);
    }
  });

  it("every model-visible destructive write carries PERSON_CONFIRMS_RULE; nothing says «sin confirmación»; the only unruled writes are solve_month and revise_proposal", () => {
    const tools = recordToolList((server) => registerAllTools(server, { version: "", scope: "full" }));
    const modelVisible = (t: (typeof tools)[number]) => {
      const visibility = (t.meta as { ui?: { visibility?: string[] } } | null)?.ui?.visibility;
      return !Array.isArray(visibility) || visibility.includes("model");
    };
    for (const tool of tools) {
      const description = String(tool.description ?? "");
      const annotations = (tool.annotations ?? {}) as { destructiveHint?: boolean; readOnlyHint?: boolean };
      expect(description, tool.name).not.toMatch(/sin\s+confirmación/);
      if (annotations.destructiveHint === true && modelVisible(tool)) expect(description, tool.name).toContain(PERSON_CONFIRMS_RULE);
      if (!modelVisible(tool)) expect(description, tool.name).not.toContain(PERSON_CONFIRMS_RULE);
    }
    // The inverse: a model-visible write without readOnlyHint and without the rule is one of exactly two.
    const unruled = tools
      .filter((t) => modelVisible(t))
      .filter((t) => (t.annotations as { readOnlyHint?: boolean } | null)?.readOnlyHint !== true)
      .filter((t) => !String(t.description ?? "").includes(PERSON_CONFIRMS_RULE))
      .map((t) => t.name);
    expect(unruled.sort()).toEqual(["revise_proposal", "solve_month"]);
  });

  it("allowlistedServer: a name outside the list is not registered; listed ones register unchanged; other members forward", () => {
    const registered: { name: string; config: unknown }[] = [];
    const resources: string[] = [];
    const target = {
      registerTool(name: string, config: unknown) {
        registered.push({ name, config });
        return { name };
      },
      registerResource(name: string) {
        resources.push(name);
        return this;
      },
      label: "target",
    };
    const server = allowlistedServer(target as never, ["ping", "get_service"]) as unknown as typeof target;
    const config = { title: "t" };
    expect(server.registerTool("ping", config)).toEqual({ name: "ping" });
    expect(server.registerTool("set_member_access", { title: "x" })).toBeUndefined();
    expect(registered).toEqual([{ name: "ping", config }]);
    expect(registered[0]!.config).toBe(config);
    server.registerResource("card");
    expect(resources).toEqual(["card"]);
    expect(server.label).toBe("target");
  });

  it("scope selection: tier × consent (createdAt vs ADMIN_WRITES_CUTOFF) × client", async () => {
    expect(Date.parse(ADMIN_WRITES_CUTOFF)).toBeGreaterThan(Date.parse(LEGACY_GRANT_CUTOFF));
    const cases: [string, ReturnType<typeof liveAccess>, string, "claude" | "chatgpt" | "loopback", readonly string[]][] = [
      ["super-admin claude", liveAccess("super-admin"), BEFORE_CUTOFF, "claude", EXPECTED_TOOLS],
      ["super-admin chatgpt", liveAccess("super-admin"), AFTER_CUTOFF, "chatgpt", EXPECTED_TOOLS_NO_APPS],
      ["admin before cutoff, claude", liveAccess("admin"), BEFORE_CUTOFF, "claude", READ_TIER_TOOL_NAMES],
      ["admin before cutoff, chatgpt", liveAccess("admin"), BEFORE_CUTOFF, "chatgpt", READ_TIER_TOOL_NAMES],
      ["admin at cutoff, claude", liveAccess("admin"), AT_CUTOFF, "claude", [...ADMIN_TIER_TOOLS]],
      ["admin after cutoff, claude", liveAccess("admin"), AFTER_CUTOFF, "claude", [...ADMIN_TIER_TOOLS]],
      ["admin after cutoff, chatgpt", liveAccess("admin"), AFTER_CUTOFF, "chatgpt", ADMIN_TIER_TOOL_NAMES_NO_APPS],
      ["admin after cutoff, loopback", liveAccess("admin"), AFTER_CUTOFF, "loopback", ADMIN_TIER_TOOL_NAMES_NO_APPS],
      ["admin, unparseable createdAt", liveAccess("admin"), "not-a-date", "claude", READ_TIER_TOOL_NAMES],
    ];
    for (const [label, access, createdAt, client, expected] of cases) {
      __clearGrantCache();
      h.getMemberAccess.mockResolvedValue(access);
      const tools = await listedTools(await accessToken(grantAt(createdAt, client)));
      expect(tools.map((t) => t.name), label).toEqual([...expected]);
    }
  });

  it("a worship admin's grant made before the cutoff sees exactly the eleven reads on ANY agent: slice A's list and digest", async () => {
    h.getMemberAccess.mockResolvedValue(liveAccess("admin"));
    for (const client of ["claude", "chatgpt", "loopback"] as const) {
      __clearGrantCache();
      // Seeded relative to the cutoff, never the clock: the suite holds with the placeholder and the real value.
      const tools = await listedTools(await accessToken(grantAt(BEFORE_CUTOFF, client)));
      expect(tools.map((t) => t.name), client).toEqual(READ_TIER_TOOL_NAMES);
      for (const tool of tools) {
        expect(tool.annotations, tool.name).toEqual(expectedAnnotations(tool.name));
        expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
        expect(tool._meta?.ui, tool.name).toBeUndefined();
        expect(tool.inputSchema?.properties?.[TOOLS_VERSION_ARG]?.description, tool.name).toContain(`"${TOOL_LIST_VERSIONS.adminRead}"`);
      }
    }
  });

  it("adminRead does not know any other tool: every write and app tool is «not found», before any handler", async () => {
    h.getMemberAccess.mockResolvedValue(liveAccess("admin"));
    const token = await accessToken(grantAt(BEFORE_CUTOFF));
    expect(NON_READ_TOOLS.length).toBeGreaterThan(0);
    for (const name of NON_READ_TOOLS) {
      const error = await rpcError(rpc("tools/call", { name, arguments: { toolsVersion: TOOL_LIST_VERSIONS.adminRead } }), token);
      expect(error, name).toEqual({ code: -32602, message: `Tool ${name} not found` });
    }
    // A plausible-looking edit_setlist is refused the same way.
    const error = await rpcError(
      rpc("tools/call", { name: "edit_setlist", arguments: { serviceId: "role-1", roleRev: "r", observed: { state: "none" }, rows: [] } }),
      token,
    );
    expect(error?.message).toBe("Tool edit_setlist not found");
    const ping = await rpcResult(await POST(mcpRequest(rpc("tools/call", { name: "ping", arguments: {} }), { token })));
    expect(ping.isError).toBeFalsy();
  });

  it("on every admin list, every people and Kids tool is «not found», before any handler", async () => {
    h.getMemberAccess.mockResolvedValue(liveAccess("admin"));
    for (const [createdAt, client] of [[AFTER_CUTOFF, "claude"], [AFTER_CUTOFF, "chatgpt"], [BEFORE_CUTOFF, "claude"]] as const) {
      __clearGrantCache();
      const token = await accessToken(grantAt(createdAt, client));
      for (const name of SUPER_ADMIN_ONLY_TOOLS) {
        const error = await rpcError(rpc("tools/call", { name, arguments: {} }), token);
        expect(error, `${client} ${createdAt} ${name}`).toEqual({ code: -32602, message: `Tool ${name} not found` });
      }
    }
  });

  it("an admin on a claude.ai grant after the cutoff gets the card resources and its own toolsVersion; on any other agent, no app tool and no resources", async () => {
    h.getMemberAccess.mockResolvedValue(liveAccess("admin"));
    const claude = await accessToken(grantAt(AFTER_CUTOFF, "claude"));
    const init = await rpcResult(await POST(mcpRequest(INITIALIZE, { token: claude })));
    expect((init.capabilities as Record<string, unknown>).resources).toBeDefined();
    expect(await rpcError(rpc("resources/list"), claude)).toBeUndefined();
    for (const tool of await listedTools(claude)) {
      const visibility = (tool._meta?.ui as { visibility?: string[] } | undefined)?.visibility;
      if (visibility && !visibility.includes("model")) continue;
      expect(tool.inputSchema?.properties?.[TOOLS_VERSION_ARG]?.description, tool.name).toContain(`"${TOOL_LIST_VERSIONS.admin}"`);
    }
    __clearGrantCache();
    const chatgpt = await accessToken(grantAt(AFTER_CUTOFF, "chatgpt"));
    for (const name of APP_ONLY_TOOL_NAMES) {
      expect(await rpcError(rpc("tools/call", { name, arguments: {} }), chatgpt), name).toEqual({ code: -32602, message: `Tool ${name} not found` });
    }
    const noApps = await rpcResult(await POST(mcpRequest(INITIALIZE, { token: chatgpt })));
    expect((noApps.capabilities as Record<string, unknown>).resources).toBeUndefined();
    expect(await rpcError(rpc("resources/list"), chatgpt)).toBeDefined();
    for (const tool of await listedTools(chatgpt)) {
      expect(tool.inputSchema?.properties?.[TOOLS_VERSION_ARG]?.description, tool.name).toContain(`"${TOOL_LIST_VERSIONS.adminNoApps}"`);
    }
  });

  it("a super-admin on a ChatGPT or loopback grant gets every tool but the app-only five, and no card resources", async () => {
    for (const client of ["chatgpt", "loopback"] as const) {
      __clearGrantCache();
      const token = await accessToken(await liveGrant({ client }));
      const tools = await listedTools(token);
      expect(tools.map((t) => t.name), client).toEqual(EXPECTED_TOOLS_NO_APPS);
      for (const tool of tools) {
        const visibility = (tool._meta?.ui as { visibility?: string[] } | undefined)?.visibility;
        expect(visibility, tool.name).toBeUndefined();
        expect(tool.inputSchema?.properties?.[TOOLS_VERSION_ARG]?.description, tool.name).toContain(`"${TOOL_LIST_VERSIONS.fullNoApps}"`);
      }
      for (const name of APP_ONLY_TOOL_NAMES) {
        const error = await rpcError(rpc("tools/call", { name, arguments: {} }), token);
        expect(error, `${client} ${name}`).toEqual({ code: -32602, message: `Tool ${name} not found` });
      }
      // No resources capability, so no resources/list and no card.
      const init = await rpcResult(await POST(mcpRequest(INITIALIZE, { token })));
      expect((init.capabilities as Record<string, unknown>).resources, client).toBeUndefined();
      expect(await rpcError(rpc("resources/list"), token), client).toBeDefined();
      expect(await rpcError(rpc("resources/read", { uri: PROPOSAL_CARD_URI }), token), client).toBeDefined();
    }
  });

  it("a worship admin's read-only handler advertises no resources", async () => {
    h.getMemberAccess.mockResolvedValue(liveAccess("admin"));
    const token = await accessToken(grantAt(BEFORE_CUTOFF));
    const init = await rpcResult(await POST(mcpRequest(INITIALIZE, { token })));
    expect((init.capabilities as Record<string, unknown>).resources).toBeUndefined();
    expect(init.capabilities).toMatchObject({ tools: { listChanged: false } });
    expect(await rpcError(rpc("resources/list"), token)).toBeDefined();
  });

  it("the tier is LIVE: the same grant moves between lists as the role changes, and the principal carries it", async () => {
    const grantId = grantAt(AFTER_CUTOFF);
    const token = await accessToken(grantId);
    h.getMemberAccess.mockResolvedValue(liveAccess("admin"));
    expect((await listedTools(token)).map((t) => t.name)).toEqual([...ADMIN_TIER_TOOLS]);
    expect(h.forwarded.at(-1)!.auth!.extra).toEqual({ sub: MEMBER, grantId, tier: "admin" });
    h.getMemberAccess.mockResolvedValue(liveAccess("super-admin"));
    expect((await listedTools(token)).map((t) => t.name)).toEqual(EXPECTED_TOOLS);
    expect(h.forwarded.at(-1)!.auth!.extra).toEqual({ sub: MEMBER, grantId, tier: "full" });
    // A live demotion back to admin switches the list on the next request.
    h.getMemberAccess.mockResolvedValue(liveAccess("admin"));
    expect((await listedTools(token)).map((t) => t.name)).toEqual([...ADMIN_TIER_TOOLS]);
    h.getMemberAccess.mockResolvedValue(liveAccess("content-editor"));
    await expectRefused({ token }, "invalid_token");
  });

  it("an admin edits only their own messages: the writer gets the admin's own sub as actor, and its not_author is worded", async () => {
    h.getMemberAccess.mockResolvedValue(liveAccess("admin"));
    h.editServiceThreadMessage.mockResolvedValue({ ok: false, status: 403, body: { error: "Forbidden", code: "not_author" } });
    const token = await accessToken(grantAt(AFTER_CUTOFF, "chatgpt"));
    const args = { serviceId: "special-1", key: "k1a2b3c4d5e6", body: "Otro texto" };
    const result = await rpcResult(await POST(mcpRequest(rpc("tools/call", { name: "edit_service_message", arguments: args }), { token })));
    expect(h.editServiceThreadMessage).toHaveBeenCalledTimes(1);
    expect(h.editServiceThreadMessage).toHaveBeenCalledWith("special-1", "k1a2b3c4d5e6", { body: "Otro texto" }, { id: MEMBER });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("tus propios mensajes");
  });

  it("subscriptions/listen is refused on every list (no held streams, O2/O9)", async () => {
    const cases: [string, ReturnType<typeof liveAccess>, "claude" | "chatgpt", string][] = [
      ["full", liveAccess("super-admin"), "claude", BEFORE_CUTOFF],
      ["fullNoApps", liveAccess("super-admin"), "chatgpt", BEFORE_CUTOFF],
      ["admin", liveAccess("admin"), "claude", AFTER_CUTOFF],
      ["adminNoApps", liveAccess("admin"), "chatgpt", AFTER_CUTOFF],
      ["adminRead", liveAccess("admin"), "claude", BEFORE_CUTOFF],
    ];
    for (const [label, access, client, createdAt] of cases) {
      __clearGrantCache();
      h.getMemberAccess.mockResolvedValue(access);
      const token = await accessToken(grantAt(createdAt, client));
      const res = await POST(
        modernRequest("subscriptions/listen", { notifications: { toolsListChanged: true } }, { token, id: 9 }),
      );
      expect(res.headers.get("content-type"), label).not.toMatch(/event-stream/);
      const { done, text } = await readWithin(res, 1000);
      expect(done, label).toBe(true);
      const message = JSON.parse(text) as { result?: unknown; error?: { code: number } };
      expect(message.result, label).toBeUndefined();
      expect(message.error?.code, label).toBe(-32603);
    }
  });

  describe("a grant with no stored client (before ADR-0083)", () => {
    function legacyGrant(origin: string, createdAt: string): string {
      const id = newGrantId();
      const doc = buildGrantDocument({
        id,
        sub: MEMBER,
        clientId: CLIENT_ID,
        origin,
        client: "claude",
        refreshJti: "j",
        createdAt,
      }) as unknown as Record<string, unknown>;
      delete doc.client;
      h.docs.set(id, { ...doc, _rev: "r1" } as never);
      return id;
    }
    const before = new Date(Date.parse(LEGACY_GRANT_CUTOFF) - 60_000).toISOString();
    const after = new Date(Date.parse(LEGACY_GRANT_CUTOFF) + 60_000).toISOString();

    it("on production, made before the cutoff, is Claude's: the full list, card included", async () => {
      stubEnv({ vercelEnv: "production" });
      const id = legacyGrant(PRODUCTION_ORIGIN, before);
      const tools = await listedTools(await accessToken(id, { origin: PRODUCTION_ORIGIN }), PRODUCTION_HOST);
      expect(tools.map((t) => t.name)).toEqual(EXPECTED_TOOLS);
    });

    it("made after the cutoff, or anywhere but production, fails closed to no app tools", async () => {
      stubEnv({ vercelEnv: "production" });
      const late = legacyGrant(PRODUCTION_ORIGIN, after);
      expect((await listedTools(await accessToken(late, { origin: PRODUCTION_ORIGIN }), PRODUCTION_HOST)).map((t) => t.name)).toEqual(
        EXPECTED_TOOLS_NO_APPS,
      );
      stubEnv();
      __clearGrantCache();
      const dev = legacyGrant(PREVIEW_ORIGIN, before);
      expect((await listedTools(await accessToken(dev))).map((t) => t.name)).toEqual(EXPECTED_TOOLS_NO_APPS);
    });
  });
});

describe("/api/mcp — a server failure is a fixed 500 and never echoes (E1)", () => {
  async function expectServerError(res: Response) {
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("www-authenticate")).toBeNull();
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error: "server_error" });
  }

  it("a failed grant read is a 500, not a 401 (the token is not at fault), and dispatches nothing", async () => {
    const token = await accessToken(await liveGrant());
    h.failNext.fetch = Object.assign(new Error("Sanity said: internal detail"), { statusCode: 502 });
    const request = mcpRequest(rpc("tools/list"), { token });
    await expectServerError(await POST(request));
    expect(h.forwarded).toHaveLength(0);
    expect(h.getMemberAccess).not.toHaveBeenCalled();
    expect(consoleText()).not.toMatch(/internal detail/);
  });

  it("a failed member lookup is a 500 and dispatches nothing", async () => {
    const token = await accessToken(await liveGrant());
    h.getMemberAccess.mockRejectedValue(new Error("Sanity said: internal detail"));
    const request = mcpRequest(rpc("tools/list"), { token });
    await expectServerError(await POST(request));
    expect(h.forwarded).toHaveLength(0);
    expect(consoleText()).not.toMatch(/internal detail/);
  });

  it("an unexpected throw is a fixed 500; the error is neither echoed nor logged", async () => {
    const token = await accessToken(await liveGrant());
    const request = mcpRequest(rpc("tools/list"), { token });
    const realGet = request.headers.get.bind(request.headers);
    vi.spyOn(request.headers, "get").mockImplementation((name: string) => {
      if (name.toLowerCase() === "authorization") throw new Error("internal detail");
      return realGet(name);
    });
    await expectServerError(await POST(request));
    expect(h.forwarded).toHaveLength(0);
    expect(consoleText()).not.toMatch(/internal detail/);
  });
});

// ── the SR-verification gap is stated, not excepted (P3 D15) ─────────────────
//
// The SR-verification coverage scan (`srVerificationRunContext.test.ts`) marks a
// route delivery-capable when the route's OWN source names one of
// `DELIVERY_CAPABLE_IMPORTS`, and then requires `withVerificationRunContext`. It
// follows no import, so it cannot see `/api/mcp`'s reach, which is transitive
// (route → the tool modules → the domain modules → the side-effect helpers). An
// exception entry for this route would never be exercised, so there is none.
// What IS pinned is the one property the scan can see: this route imports no
// delivery-capable name directly and is not wrapped. A delivery-capable import
// added here fails this test (and the scan), so it has to come with a wrapper
// decision. The gap itself is stated in docs/MCP.md («Known behaviours») and
// ADR-0043. Comments are stripped first: prose may name a module, code may not.

const ROUTE_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../mcp/route.ts");

/** The delivery-capable names `code` reaches directly, plus the wrapper if it is used. */
function directDeliveryReach(code: string): string[] {
  const found: string[] = DELIVERY_CAPABLE_IMPORTS.filter((name) => code.includes(name));
  if (code.includes("withVerificationRunContext(")) found.push("withVerificationRunContext(");
  return found;
}

describe("/api/mcp — reaches delivery only transitively, and is deliberately unwrapped (D15)", () => {
  const code = stripComments(readFileSync(ROUTE_FILE, "utf8"));

  it("reads the real route source (a scan of nothing would pass forever)", () => {
    expect(code).toContain("createMcpHandler(");
    expect(code).toContain("export const POST = handle;");
    expect(DELIVERY_CAPABLE_IMPORTS).toContain("publishReadyCommit");
  });

  it("imports none of DELIVERY_CAPABLE_IMPORTS directly and does not use withVerificationRunContext", () => {
    expect(directDeliveryReach(code)).toEqual([]);
  });

  it("control: a delivery-capable import planted in the route is caught", () => {
    expect(
      directDeliveryReach(`${code}\nimport { publishReady } from "@/app/utils/publishReadyCommit";\n`),
    ).toEqual(["publishReadyCommit"]);
    expect(directDeliveryReach(`${code}\nexport const PUT = withVerificationRunContext(handle);\n`)).toEqual([
      "withVerificationRunContext(",
    ]);
  });

  it("control: a name in a comment is prose, not reach", () => {
    const commented = stripComments(`// delegates to publishReadyCommit\n/* utils/push */\nconst x = 1;\n`);
    expect(directDeliveryReach(commented)).toEqual([]);
  });
});

describe("/api/mcp — the proposal card resource (MCP Apps, S1)", () => {
  const READ = rpc("resources/read", { uri: PROPOSAL_CARD_URI });

  it("is behind the bearer check like every tool: no token, no document", async () => {
    const forwardedBefore = h.forwarded.length;
    await expectUnauthorized(await POST(mcpRequest(READ)), "no_token");
    expect(h.forwarded).toHaveLength(forwardedBefore);
  });

  it("an authenticated read answers the inline card as an MCP App document", async () => {
    const token = await accessToken(await liveGrant());
    const result = await rpcResult(await POST(mcpRequest(READ, { token })));
    const [content] = result.contents as Record<string, unknown>[];
    expect(content).toMatchObject({ uri: PROPOSAL_CARD_URI, mimeType: "text/html;profile=mcp-app" });
    expect(content!.text).toBe(PROPOSAL_CARD_HTML);
  });

  it("its URI carries a digest of the document, and the first URI still serves the same card (ADR-0069)", async () => {
    expect(PROPOSAL_CARD_URI).toMatch(/^ui:\/\/owt\/proposal-editor\/[0-9a-f]{8}$/);
    const token = await accessToken(await liveGrant());
    const legacy = await rpcResult(await POST(mcpRequest(rpc("resources/read", { uri: LEGACY_PROPOSAL_CARD_URI }), { token })));
    const [content] = legacy.contents as Record<string, unknown>[];
    expect(content).toMatchObject({ uri: LEGACY_PROPOSAL_CARD_URI, mimeType: "text/html;profile=mcp-app" });
    expect(content!.text).toBe(PROPOSAL_CARD_HTML);
    // An earlier build's URI is not listed but still answers the current card.
    const older = `${LEGACY_PROPOSAL_CARD_URI}/00000000`;
    const old = await rpcResult(await POST(mcpRequest(rpc("resources/read", { uri: older }), { token })));
    expect((old.contents as Record<string, unknown>[])[0]).toMatchObject({ uri: older, text: PROPOSAL_CARD_HTML });
  });

  it("the 2026-07-28 era reads it too (Mcp-Name is the resource URI)", async () => {
    const token = await accessToken(await liveGrant());
    const result = await modernResult(
      await POST(modernRequest("resources/read", { uri: PROPOSAL_CARD_URI }, { token, name: PROPOSAL_CARD_URI })),
    );
    expect((result.contents as Record<string, unknown>[])[0]).toMatchObject({ mimeType: "text/html;profile=mcp-app" });
  });

  it("is listed, and initialize advertises resources without list-changed notifications", async () => {
    const token = await accessToken(await liveGrant());
    const list = await rpcResult(await POST(mcpRequest(rpc("resources/list"), { token })));
    expect((list.resources as Record<string, unknown>[]).map((r) => [r.uri, r.mimeType])).toEqual([
      [PROPOSAL_CARD_URI, "text/html;profile=mcp-app"],
      [LEGACY_PROPOSAL_CARD_URI, "text/html;profile=mcp-app"],
    ]);
    const init = await rpcResult(await POST(mcpRequest(INITIALIZE, { token })));
    expect(init.capabilities).toMatchObject({ resources: { listChanged: false } });
    expect((init.capabilities as { resources: { subscribe?: boolean } }).resources.subscribe).not.toBe(true);
  });

  it("solve_month, revise_proposal and check_service_edits name the card in both keys; the card's own tools are app-only", async () => {
    const token = await accessToken(await liveGrant());
    const { tools } = (await rpcResult(await POST(mcpRequest(rpc("tools/list"), { token })))) as {
      tools: { name: string; _meta?: Record<string, unknown> }[];
    };
    const withCard = tools.filter((t) => t._meta && ("ui" in t._meta || "ui/resourceUri" in t._meta));
    expect(withCard.map((t) => t.name)).toEqual([
      "solve_month", "check_proposal_edits", "save_proposal_edits", "revise_proposal", "check_service_edits", "check_service_edits_app",
      "save_service_edits_app", "delete_services_app",
    ]);
    const meta = new Map(withCard.map((t) => [t.name, t._meta]));
    for (const name of ["solve_month", "revise_proposal", "check_service_edits"]) {
      expect(meta.get(name), name).toEqual({ ui: { resourceUri: PROPOSAL_CARD_URI }, "ui/resourceUri": PROPOSAL_CARD_URI });
    }
    // Q1 (1): the force flag lives only on a tool a host that honours MCP Apps hides from the model.
    for (const name of ["check_proposal_edits", "save_proposal_edits", "check_service_edits_app", "save_service_edits_app", "delete_services_app"]) {
      expect(meta.get(name), name).toEqual({ ui: { resourceUri: PROPOSAL_CARD_URI, visibility: ["app"] } });
    }
  });
});
