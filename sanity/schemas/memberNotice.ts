import { defineType } from "sanity";

import { MEMBER_NOTICE_FIELD, MEMBER_NOTICE_TYPE } from "../../app/appAuth/documentTypes";

/**
 * Internal «aviso» (N-N1, spec 2026-12-11 D3): one document per push send, `memberNotice.<uuid>`
 * (dotted: private, the dataset is public). The deployment that sent it (`origin`, a URL; every read
 * filters on it), the ministry it belongs to, the push category, the push's own words, when it was
 * recorded, and the member ids it was sent to as plain strings (never references, so deleting a member
 * is never blocked).
 *
 * Written only by `app/utils/memberNoticeCommit.ts` (and deleted by its prune at 400 days, MA2; members see only
 * the last 60 days, admins read up to 150 days in «Actividad»); hidden and
 * read-only in the Studio. Names come from the import-free `app/appAuth/documentTypes.ts`.
 */
export const memberNotice = defineType({
  name: MEMBER_NOTICE_TYPE,
  title: "Aviso (internal)",
  type: "document",
  hidden: true,
  readOnly: true,
  description: "Interno: un aviso que se mandó por push. No editar ni borrar a mano.",
  fields: [
    { name: MEMBER_NOTICE_FIELD.origin, title: "Origin", type: "string" },
    { name: MEMBER_NOTICE_FIELD.ministry, title: "Ministerio", type: "string" },
    { name: MEMBER_NOTICE_FIELD.kind, title: "Categoría", type: "string" },
    { name: MEMBER_NOTICE_FIELD.title, title: "Título", type: "string" },
    { name: MEMBER_NOTICE_FIELD.body, title: "Texto", type: "string" },
    { name: MEMBER_NOTICE_FIELD.path, title: "Ruta", type: "string" },
    { name: MEMBER_NOTICE_FIELD.createdAt, title: "Registrado", type: "datetime" },
    { name: MEMBER_NOTICE_FIELD.recipients, title: "Destinatarios (ids)", type: "array", of: [{ type: "string" }] },
  ],
  preview: {
    select: { title: "title", createdAt: "createdAt" },
    prepare(sel: { title?: string; createdAt?: string }) {
      return { title: sel.title ?? "Aviso", subtitle: sel.createdAt ?? "sin fecha" };
    },
  },
});
