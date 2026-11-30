// The writer bodies the app's two publication doors build (A-W3 spec D3, D4). The door builds the
// body from the path id and the two fields it reads; nothing else the client sent reaches a
// writer, so `recover`, a batch or another id cannot be expressed from the app. Shape checks
// beyond «a string» and «an array of strings» are the writers' own parsers'
// (`parsePublishReadyRequest`, `parseUnpublishRequest`).
//
// Neutral: no client, no I/O.

type Bad = { ok: false; body: { error: "invalid_request"; conflict: false; details: { issues: string[] } } };

const bad = (issue: string): Bad => ({
  ok: false,
  body: { error: "invalid_request", conflict: false, details: { issues: [issue] } },
});

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export type AppPublishBody =
  | { mode: "ready"; roles: [{ id: string; rev: string }] }
  | { mode: "override"; roles: [{ id: string; rev: string; acknowledgedBlockers: string[] }] };

/** `{ rev }` → ready; `{ rev, acknowledgedBlockers }` → override. A non-object body is refused. */
export function appPublishBody(roleId: string, raw: unknown): { ok: true; body: AppPublishBody } | Bad {
  if (!isObj(raw)) return bad("body");
  if (typeof raw.rev !== "string") return bad("rev");
  if (raw.acknowledgedBlockers === undefined) {
    return { ok: true, body: { mode: "ready", roles: [{ id: roleId, rev: raw.rev }] } };
  }
  const ack = raw.acknowledgedBlockers;
  if (!Array.isArray(ack) || !ack.every((c) => typeof c === "string")) return bad("acknowledgedBlockers");
  return { ok: true, body: { mode: "override", roles: [{ id: roleId, rev: raw.rev, acknowledgedBlockers: [...ack] }] } };
}

/** `{ rev }` → `{ roles: [{ id, rev }] }`. A non-object body is refused. */
export function appUnpublishBody(roleId: string, raw: unknown): { ok: true; body: { roles: [{ id: string; rev: string }] } } | Bad {
  if (!isObj(raw)) return bad("body");
  if (typeof raw.rev !== "string") return bad("rev");
  return { ok: true, body: { roles: [{ id: roleId, rev: raw.rev }] } };
}
