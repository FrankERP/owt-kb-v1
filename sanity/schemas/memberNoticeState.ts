import { defineType } from "sanity";

import { MEMBER_NOTICE_STATE_FIELD, MEMBER_NOTICE_STATE_TYPE } from "../../app/appAuth/documentTypes";

/**
 * Internal read state of a member's avisos on one deployment (N-N1, spec 2026-12-11 D4):
 * `memberNoticeState.<originKey>.<memberId>` (dotted: private). `readBefore` is the «Marcar todo como
 * leído» cursor; `readIds` lists the avisos opened one by one after it, bounded by the 60-day window.
 *
 * Written only by `app/utils/memberNoticeCommit.ts`; hidden and read-only in the Studio. Names come from
 * the import-free `app/appAuth/documentTypes.ts`.
 */
export const memberNoticeState = defineType({
  name: MEMBER_NOTICE_STATE_TYPE,
  title: "Avisos leídos (internal)",
  type: "document",
  hidden: true,
  readOnly: true,
  description: "Interno: qué avisos ya leyó un miembro. No editar ni borrar a mano.",
  fields: [
    { name: MEMBER_NOTICE_STATE_FIELD.member, title: "Miembro (id)", type: "string" },
    { name: MEMBER_NOTICE_STATE_FIELD.origin, title: "Origin", type: "string" },
    { name: MEMBER_NOTICE_STATE_FIELD.readBefore, title: "Leído hasta", type: "datetime" },
    {
      name: MEMBER_NOTICE_STATE_FIELD.readIds,
      title: "Leídos uno por uno",
      type: "array",
      of: [
        {
          type: "object",
          name: "memberNoticeRead",
          fields: [
            { name: "id", title: "Aviso", type: "string" },
            { name: "createdAt", title: "Registrado", type: "datetime" },
          ],
        },
      ],
    },
  ],
  preview: {
    select: { readBefore: "readBefore" },
    prepare(sel: { readBefore?: string }) {
      return { title: "Avisos leídos", subtitle: sel.readBefore ?? "nada marcado" };
    },
  },
});
