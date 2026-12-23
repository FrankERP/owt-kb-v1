// What a Kids request that failed says, in words a Kids manager can act on: what happened and what to do
// (the pattern of `app/components/jovenes/eventWrite.ts`). The writers answer in the fixed English strings of
// `KIDS_ERROR` (`app/utils/kidsCommit.ts`, a server module), so they are matched here as text;
// `kidsWrite.test.ts` fails when that list grows without its words.
//
// Neutral module: no React, no server import.

const SENTENCE: Record<string, string> = {
  // What the screen should never send; a page left open through a deploy can.
  "date must be YYYY-MM-DD": "La fecha no llegó bien. Recarga la página e intenta de nuevo.",
  "month must be YYYY-MM": "El mes no llegó bien. Recarga la página e intenta de nuevo.",
  "seed must be a non-negative number": "La propuesta no llegó bien. Recarga la página e intenta de nuevo.",
  "seats must be an object": "Los lugares no llegaron bien. Recarga la página e intenta de nuevo.",
  "seen must be an object": "Los lugares no llegaron bien. Recarga la página e intenta de nuevo.",
  "published must be a boolean": "La publicación no llegó bien. Recarga la página e intenta de nuevo.",
  "active must be a boolean": "El cambio no llegó bien. Recarga la página e intenta de nuevo.",
  "unavailableDates must be an array": "Las fechas no llegaron bien. Recarga la página e intenta de nuevo.",
  "_rev is required": "Falta la versión de este voluntario. Recarga la página e intenta de nuevo.",
  "Unknown seat": "Ese lugar ya no existe. Recarga la página.",
  "Invalid pair id": "Una pareja no llegó bien. Recarga la página e intenta de nuevo.",
  // Someone changed the roster under this page.
  "A pair cannot hold two seats": "Una pareja no puede tener dos lugares el mismo domingo. Quítala de uno.",
  "Unknown pair": "Una de las parejas ya no existe. Recarga la página y elige otra.",
  "Pair is retired": "Una de las parejas está retirada. Reactívala en Parejas o elige otra.",
  "Pair does not belong to that room": "Una pareja solo puede cubrir su propia sala (Enseñanza la cubre cualquiera). Elige otra.",
  "Not a kids pair": "Esta pareja ya no existe. Recarga la página.",
  "Not a kids member": "Esta persona ya no está en Kids. Recarga la página.",
  stale_revision: "Alguien más cambió esto mientras editabas. Recarga la página y vuelve a intentarlo.",
  sunday_changed: "Alguien más cambió este domingo mientras editabas. Vuelve a abrir el mes y revisa.",
  // The pair form.
  "name required": "Escribe el nombre de la pareja.",
  "Invalid room": "Elige la sala de la pareja.",
  "memberIds must be two member ids": "Elige a las dos personas de la pareja.",
  "A pair needs two different members": "La pareja necesita dos personas distintas.",
  "memberIds must be kids members": "Una de esas personas ya no está en Kids. Recarga la página y elige otra.",
  "Nothing to update": "No hay cambios que guardar.",
  Forbidden: "Ya no tienes permiso para cambiar Kids, o tu sesión terminó. Vuelve a entrar.",
};

/** The words for a refused answer. The server's own Spanish sentence passes through. */
export function kidsFailureWords(status: number, body: unknown): string {
  const error = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
  if (typeof error === "string") {
    if (Object.hasOwn(SENTENCE, error)) return SENTENCE[error];
    // The Spanish refusals are sentences («No se pudo revisar el domingo. Intenta de nuevo.»).
    if (error.endsWith(".") && error.includes(" ")) return error;
  }
  if (status === 401) return "Tu sesión terminó. Vuelve a entrar.";
  if (status === 403) return SENTENCE.Forbidden;
  return status >= 500
    ? "El servidor falló. Espera un momento e intenta de nuevo."
    : "El servidor no aceptó el cambio. Recarga la página e intenta de nuevo.";
}

/** A refused answer, carrying its words. */
export class KidsRequestError extends Error {}

/** The words of a refused answer. Never throws: an answer with no readable body goes by its status. */
export async function refusalWords(res: Response): Promise<string> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // No JSON: the status decides.
  }
  return kidsFailureWords(res.status, body);
}

/** Throw the words of a refused answer; nothing for a good one. */
export async function requireOk(res: Response): Promise<void> {
  if (!res.ok) throw new KidsRequestError(await refusalWords(res));
}

/** What to say about anything a request threw: its own words, or that there was no connection. */
export function kidsErrorText(err: unknown): string {
  return err instanceof KidsRequestError ? err.message : "Sin conexión. Revisa tu internet e intenta de nuevo.";
}
