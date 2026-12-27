import { defineType } from "sanity";

import { SIGN_IN_ATTEMPTS_TYPE } from "../../app/utils/signInAttemptsType";

/**
 * Internal: the sign-in counters (ADR-0108), a FIXED set of at most 640 documents, reused for ever:
 * `signInAttempts.net-<bucket>-<0|1>` counts one 15-minute window of a share of the networks (`window`,
 * `failed`, `pending`), and `signInAttempts.none-<bucket>` counts tries at emails nobody has (`count`,
 * `windowStart`). No address and no email, coded or not. Dotted, so an untokened read never serves them.
 * Written ONLY by `app/utils/signInLimit.ts`. Deleting them only forgets the current counts.
 *
 * NOT editable content: hidden and read-only in the Studio.
 */
export const signInAttempts = defineType({
  name: SIGN_IN_ATTEMPTS_TYPE,
  title: "Sign-in attempts (internal)",
  type: "document",
  hidden: true,
  readOnly: true,
  description: "Interno: cuántos intentos de entrar fallaron. No guarda de quién ni desde dónde.",
  fields: [
    { name: "window", title: "Ventana de 15 minutos", type: "number" },
    { name: "failed", title: "Fallidos", type: "number" },
    { name: "pending", title: "En curso", type: "number" },
    { name: "count", title: "Intentos en la ventana", type: "number" },
    { name: "windowStart", title: "Inicio de la ventana", type: "datetime" },
  ],
  preview: { select: { title: "_id" } },
});
