import "server-only";

// The sealed waiver of «Aplicar de todos modos» on the phone (A-M5 spec D3, ADR-0091 addendum).
//
// WHY A SEAL. A fallback option's break keys embed member ids and rule keys (`s:` + a finding key with its
// `members`, `m:<code>|<memberId>|<month>|n`, `i:` + an instance key — `availabilityConflicts.ts`), and the
// writer (`applyAvailabilityFix`) needs those exact strings back as `waive`. No member id may cross the
// native app's wire, so the read hands the phone ONE opaque string per fallback and the apply door opens
// it. The seal is for confidentiality, not authorization: the writer still re-derives the breaks on a
// fresh read and refuses unless they are exactly the shown ones (ADR-0079, plan 2026-11-05 §4).
//
// HOW. AES-256-GCM over the JSON `{roleId, rev, person, keys}` with a fresh 96-bit nonce, encoded
// base64url(nonce ‖ ciphertext ‖ tag). The key is HMAC-SHA256(token secret, "app-availability-seal|") —
// key separation from the member tokens (`memberTokens.ts`) and from `appliedId` below, which uses
// "app-availability-id|". Stateless: rotating `MCP_OAUTH_SECRET` kills every open seal (the phone's next
// write answers «El servicio cambió» and it rereads; `docs/SECRETS.md`).

import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

/** A seal longer than this is not offered (spec D3: 32 break keys of ~130 bytes fit with room). */
export const MAX_SEAL_CHARS = 12 * 1024;

const SEAL_LABEL = "app-availability-seal|";
const ID_LABEL = "app-availability-id|";
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

export interface WaivePayload {
  roleId: string;
  /** The role `_rev` the option was judged under. */
  rev: string;
  /** The conflict's person token. */
  person: string;
  /** The break keys, verbatim. */
  keys: string[];
}

const derive = (secret: Uint8Array, label: string) => createHmac("sha256", secret).update(label, "utf8").digest();

/** The sealed string, or null when it would exceed `MAX_SEAL_CHARS` (the option is then not offered). */
export function sealWaive(secret: Uint8Array, payload: WaivePayload, nonce: Buffer = randomBytes(NONCE_BYTES)): string | null {
  const cipher = createCipheriv("aes-256-gcm", derive(secret, SEAL_LABEL), nonce);
  const body = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  const sealed = Buffer.concat([nonce, body, cipher.getAuthTag()]).toString("base64url");
  return sealed.length > MAX_SEAL_CHARS ? null : sealed;
}

const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/** The payload, or null for anything that does not open (tampered, another key, malformed, over size). */
export function openWaive(secret: Uint8Array, sealed: string): WaivePayload | null {
  if (typeof sealed !== "string" || sealed.length === 0 || sealed.length > MAX_SEAL_CHARS || !/^[A-Za-z0-9_-]+$/.test(sealed)) return null;
  const raw = Buffer.from(sealed, "base64url");
  if (raw.length < NONCE_BYTES + TAG_BYTES + 1) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", derive(secret, SEAL_LABEL), raw.subarray(0, NONCE_BYTES));
    decipher.setAuthTag(raw.subarray(raw.length - TAG_BYTES));
    const text = Buffer.concat([decipher.update(raw.subarray(NONCE_BYTES, raw.length - TAG_BYTES)), decipher.final()]).toString("utf8");
    const v = JSON.parse(text) as Partial<WaivePayload> | null;
    if (!v || !isStr(v.roleId) || !isStr(v.rev) || !isStr(v.person) || !Array.isArray(v.keys) || !v.keys.length || !v.keys.every(isStr)) return null;
    return { roleId: v.roleId, rev: v.rev, person: v.person, keys: [...v.keys] };
  } catch {
    return null;
  }
}

/**
 * The opaque list identity of an «Aplicados» row (spec A5): the first 16 base64url characters of
 * HMAC-SHA256(HMAC-SHA256(secret, "app-availability-id|"), recordId). The record id embeds a member id
 * (`conflictRecordId`), so it never crosses; this names the same row on every read and nothing else.
 */
export function appliedId(secret: Uint8Array, recordId: string): string {
  return createHmac("sha256", derive(secret, ID_LABEL)).update(recordId, "utf8").digest().toString("base64url").slice(0, 16);
}
