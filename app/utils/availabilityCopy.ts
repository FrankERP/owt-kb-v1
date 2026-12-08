// The Spanish of «Disponibilidad › Conflictos» (ADR-0079), in ONE neutral module (no `"use client"`, no
// client import) so the web tab (`AvailabilityProposals.tsx`) and the native app's doors
// (`appAvailabilityDoor.ts`, A-M5 spec D5) word the same reasons the same way. Moved here unchanged from
// the web component (2026-12-08); the phone's variant of `NONE_COPY` drops «en Servicios» because the
// phone's card carries its own «Abrir el servicio» button (spec D10).

import type { NoneReason } from "./availabilityConflicts";
import type { BlockedReason } from "./availabilityFixCommit";

/** Why a conflict has no proposal (the web tab). */
export const NONE_COPY: Record<NoneReason, string> = {
  no_candidate: "Nadie disponible pasa las reglas. Reasígnalo a mano en Servicios.",
  song_lead: "Dirige canciones en la noche de alabanza: cámbialo a mano en Servicios.",
  unchecked: "No se pudo revisar este servicio (falta el registro de equidad del mes, o el servicio no se puede editar).",
};

/** The phone's: each web sentence minus « en Servicios» (its card has «Abrir el servicio»). */
export const NONE_COPY_PHONE: Record<NoneReason, string> = {
  no_candidate: "Nadie disponible pasa las reglas. Reasígnalo a mano.",
  song_lead: "Dirige canciones en la noche de alabanza: cámbialo a mano.",
  unchecked: "No se pudo revisar este servicio (falta el registro de equidad del mes, o el servicio no se puede editar).",
};

export const BLOCKED_COPY: Record<BlockedReason, string> = {
  no_token: "El servidor no puede leer los registros privados.",
  sources: "No se pudieron leer los servicios o las reglas.",
  incoherent: "Algún mes tiene servicios duplicados o incompletos; revísalo en Servicios.",
  engine: "El planificador no está en solver v3.",
};

/** A 409 on a click: the service moved under the screen. */
export const CONFLICT_COPY = "El servicio cambió; vuelve a revisar.";

/** «Revisar ahora»'s answers. */
export const SWEEP_COPY = {
  done: "Revisado.",
  dry: "Revisado. Fuera de producción no se guarda ni se envía correo.",
  failed: "No se pudo revisar. Intenta de nuevo.",
  blocked: (reason: BlockedReason) => `No se pudo revisar: ${BLOCKED_COPY[reason]}`,
} as const;
