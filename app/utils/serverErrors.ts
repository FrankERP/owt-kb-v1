// Production errors, turned into something that reaches a person (ADR-0099).
//
// WHY: Vercel Hobby keeps runtime logs about an hour and alerts nobody, so a route that fails for one
// member was only ever found when the member said so. Two sources feed this file:
//   · `onRequestError` (instrumentation.ts): what Next caught because nobody else did;
//   · every `console.error` of the server: most of this app's routes catch, log and answer a 500, so
//     the first source alone would miss nearly everything.
// Each distinct error becomes ONE hidden `serverError.<fingerprint>` document that counts repeats, and
// the five-minute flush cron mails the new ones, grouped (`serverErrorSweep.ts`).
//
// This half is pure: what an error is called, what is stripped from it, and what is not worth a mail.

import { createHash } from "node:crypto";

import { SERVER_ERROR_ID_PREFIX } from "./serverErrorType";

const MAX_MESSAGE = 300;
/** Cut BEFORE any pattern runs: a visitor can make a library log a very long text. */
const MAX_READ = 1_000;

export interface ServerErrorRecord {
  id: string;
  message: string;
  /** The route pattern, `/api/admin/roles/[id]`; empty for a logged error, whose tag names it. */
  route: string;
}

/**
 * Take people and secrets out of a message: it is stored and mailed. Emails, long opaque strings
 * (member ids, tokens, hashes) and links go; words and short numbers stay. Best effort: a name, or an id
 * without a digit, is only kept out by not logging it. Links go so that nobody can place one in the mail.
 */
export function redact(text: string): string {
  return text
    .replace(/[^\s"'<>(),;:@]+@[^\s"'<>(),;:@]+/g, "«correo»")
    .replace(/\w+:\/\/[^\s"'<>]+|www\.[^\s"'<>]+/gi, "«enlace»")
    .replace(/\b(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{16,}\b/g, "«id»");
}

const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();

function errorText(err: { name?: unknown; message?: unknown }): string {
  const name = typeof err.name === "string" && err.name ? err.name : "Error";
  const message = typeof err.message === "string" ? err.message : "";
  return message ? `${name}: ${message}` : name;
}

/** The same failure said with other numbers is the same failure. */
export function fingerprint(route: string, message: string): string {
  return createHash("sha256").update(`${route}\n${message.replace(/\d+/g, "#")}`).digest("hex").slice(0, 20);
}

export function makeRecord(route: string, text: string): ServerErrorRecord {
  const message = redact(oneLine(text.slice(0, MAX_READ))).slice(0, MAX_MESSAGE);
  return { id: SERVER_ERROR_ID_PREFIX + fingerprint(route, message), message, route };
}

/**
 * Logged as errors, and not one: each is either normal or already has its own alarm. Matched as the
 * start of the message. Keep the reason beside every entry; anything without one stays an alert.
 */
export const QUIET_PREFIXES: readonly string[] = [
  // Two flush callers met (ADR-0032); the other one sends the notice.
  "notify_sweep_claim_lost",
  // A member with no usable address: an expected state (docs/NOTIFICATIONS.md, destroyed-mail alarm).
  "notify_sweep_recipient_skipped",
  // These mail the super-admins themselves.
  "notify_outbox_stale",
  "notify_sweep_destroyed",
  "daily_reminders_failed",
];

/**
 * next-auth's own lines, `[next-auth][error][CODE]`. Only the CODE is ever used: what follows can be text a
 * visitor put in the address (`/api/auth/callback/google?error=…`, no session needed), and it must not reach
 * a mail.
 */
const NEXT_AUTH_LINE = /^\[next-auth\]\[error\]\[([A-Z_]{1,60})\]/;
const QUIET_NEXT_AUTH: ReadonlySet<string> = new Set([
  // The person pressed «Cancelar», or came back to an old sign-in tab.
  "OAUTH_CALLBACK_ERROR",
  // An address with a made-up `callbackUrl`: scanners.
  "INVALID_CALLBACK_URL_ERROR",
]);

/**
 * Two codes mean either «a visitor did something» or «our own sign-in code broke», and only the second must
 * be heard. `details` is next-auth's fourth argument; nothing in it is ever stored.
 */
function visitorCaused(code: string, details: unknown): boolean {
  if (QUIET_NEXT_AUTH.has(code)) return true;
  const d = (typeof details === "object" && details !== null ? details : {}) as { providerId?: unknown; name?: unknown; message?: unknown };
  // Google sent the person back with an `error` («Cancelar»). An error thrown by our callbacks has no provider.
  if (code === "OAUTH_CALLBACK_HANDLER_ERROR") return d.providerId !== undefined;
  // A broken, foreign or expired cookie. By message too: the build may shorten class names.
  if (code === "JWT_SESSION_ERROR") return /^J(WE|WT|WS|OSE)/.test(String(d.name)) || /\bJW[EST]\b|decryption operation failed|"exp" claim/.test(String(d.message));
  return false;
}

/**
 * Node's own notices, `(node:<pid>) [CODE] ExperimentalWarning: …`: something may change in a later Node.
 * Nothing failed, and a new Node release comes with its own tests. The one seen in production, about
 * `vm.USE_MAIN_CONTEXT_DEFAULT_LOADER`, is in none of our code or packages (most likely how Vercel loads the server).
 * Only these two names, and only as Node prints them: its other warnings (a listener leak, an unhandled
 * rejection) are real problems.
 */
const NODE_NOTICE = /^\(node:\d+\) (?:\[\w+\] )?(?:Experimental|Deprecation)Warning: /;

/** Asked again when mailing, so what was stored before a text became quiet is not mailed either. */
export const isQuiet = (text: string): boolean =>
  NODE_NOTICE.test(text) || QUIET_PREFIXES.some((p) => text === p || text.startsWith(p + " ") || text.startsWith(p + ":"));

/** A structured line, `{"event":"…"}`: its name and reason only. Other fields can carry member ids. */
function eventText(line: string): string | null {
  if (!line.startsWith("{")) return null;
  try {
    const o: unknown = JSON.parse(line);
    if (typeof o !== "object" || o === null) return null;
    const { event, reason } = o as { event?: unknown; reason?: unknown };
    if (typeof event !== "string") return null;
    return typeof reason === "string" ? `${event} ${reason}` : event;
  } catch {
    return null;
  }
}

/** What one `console.error(...)` says, or null when it is not to be reported. */
export function fromConsole(args: readonly unknown[]): ServerErrorRecord | null {
  const first = args[0];
  const auth = typeof first === "string" ? NEXT_AUTH_LINE.exec(first) : null;
  if (auth) return visitorCaused(auth[1], args[3]) ? null : makeRecord("", `[next-auth] ${auth[1]}`);
  // A lone Error is Next printing one it also gives to `onRequestError`. This app always logs a tag first.
  if (args.length === 1 && first instanceof Error) return null;
  const parts: string[] = [];
  for (const a of args) {
    if (typeof a === "string") {
      // Next's own print of an uncaught error; `onRequestError` already reports it, with its route.
      if (a.includes("⨯")) return null;
      if (a) parts.push(eventText(a) ?? a);
    } else if (a instanceof Error) {
      if ("digest" in a) return null;
      parts.push(errorText(a));
    } else if (typeof a === "number") parts.push(String(a));
    // An object may hold a member's data: its presence is not worth its content.
  }
  const text = oneLine(parts.join(" "));
  if (!text || isQuiet(text)) return null;
  return makeRecord("", text);
}

/** What Next caught. A visitor who left mid-answer is not an error. */
export function fromRequestError(err: unknown, routePath: string): ServerErrorRecord | null {
  const e = typeof err === "object" && err !== null ? (err as { name?: unknown; message?: unknown }) : { message: String(err) };
  if (e.name === "AbortError" || e.name === "ResponseAborted") return null;
  return makeRecord(routePath, errorText(e));
}
