import "server-only";

import { APP_REVOKE_REASON, loadAppGrant, revokeAppGrant } from "@/app/appAuth/grantStore";
import { isAppGrantId } from "@/app/appAuth/grantDocument";

/**
 * «Cerrar sesión en ese dispositivo» (ADR-0091 spec D9; N-PF1 D1/D8) — the person closes ONE of their
 * own native-app sessions. Moved verbatim out of `POST /api/me/app-sessions/[grantId]/revoke`; called
 * by that route and by the native app's `POST /api/app/v1/me/app-sessions/[grantId]/revoke` (which
 * also refuses the calling session's own grant: that one ends only through «Cerrar sesión»).
 *
 * Refused unless the grant is the person's (`sub`) AND this deployment's (`origin`). A grant that is
 * not theirs, not this deployment's, already revoked or absent answers the same 404, so this is no
 * oracle for anyone else's sessions. The grant is read FRESH: the 30 s cache could hide a revocation
 * another path just wrote. The caller authenticates and passes `sub` and `origin`.
 *
 * Not a `*Commit` module: it reaches only the grant store, which sends nothing.
 */

export const REVOKE_NOT_FOUND = { error: "Sesión no encontrada." } as const;
export const REVOKE_UNAVAILABLE = { error: "No se pudo cerrar; intenta de nuevo." } as const;

export interface RevokeOutcome {
  status: number;
  body: Record<string, unknown>;
}

export async function revokeOwnGrant(sub: string, origin: string, grantId: string): Promise<RevokeOutcome> {
  if (!isAppGrantId(grantId)) return { status: 404, body: { ...REVOKE_NOT_FOUND } };

  const loaded = await loadAppGrant(grantId, { fresh: true });
  if (!loaded.ok) {
    if (loaded.reason === "server_error") {
      console.error("[app-auth] /me revoke: grant read failed", loaded.cause);
      return { status: 503, body: { ...REVOKE_UNAVAILABLE } };
    }
    return { status: 404, body: { ...REVOKE_NOT_FOUND } };
  }
  if (loaded.grant.sub !== sub || loaded.grant.origin !== origin) {
    return { status: 404, body: { ...REVOKE_NOT_FOUND } };
  }

  const revoked = await revokeAppGrant(grantId, APP_REVOKE_REASON.member);
  if (!revoked.ok) {
    console.error("[app-auth] /me revoke: write failed", revoked.cause);
    return { status: 503, body: { ...REVOKE_UNAVAILABLE } };
  }
  return { status: 200, body: { ok: true } };
}
