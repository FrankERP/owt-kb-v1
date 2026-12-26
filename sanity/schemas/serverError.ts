import { defineType } from "sanity";

import { SERVER_ERROR_TYPE } from "../../app/utils/serverErrorType";

/**
 * One distinct production error (ADR-0099), `serverError.<fingerprint>` (dotted: private). Written only by
 * `app/utils/serverErrorCapture.ts` and `serverErrorSweep.ts`; hidden and read-only in the Studio. The
 * message is stored already without emails or ids.
 */
export const serverError = defineType({
  name: SERVER_ERROR_TYPE,
  title: "Error de la app (internal)",
  type: "document",
  hidden: true,
  readOnly: true,
  description: "Interno: un error de producción y cuántas veces pasó. Se borra solo a los 60 días.",
  fields: [
    { name: "message", title: "Mensaje", type: "string" },
    { name: "route", title: "Ruta", type: "string" },
    { name: "count", title: "Veces", type: "number" },
    { name: "countAtNotice", title: "Veces al último aviso", type: "number" },
    { name: "attempts", title: "Intentos de aviso", type: "number" },
    { name: "firstAt", title: "Primera vez", type: "datetime" },
    { name: "lastAt", title: "Última vez", type: "datetime" },
    { name: "notifiedAt", title: "Último aviso", type: "datetime" },
  ],
  preview: { select: { title: "message", subtitle: "lastAt" } },
});
