import { defineType } from "sanity";

/**
 * Internal: what one member did in Backstage (MA1, spec 2026-12-13-member-activity-detail-design.md D1).
 *
 * `_id` is `memberActivity.<sha256hex(memberId)>`: dotted, so an untokened read never serves it (the dataset
 * is public). The days each surface was used, the services opened, the last availability changes, when the
 * one-time notice was seen (and which version), and, since MA2, when each aviso was opened or marked read on the
 * iPhone; every list capped (about a year of activity, for the year-end summary). `member` is a plain string, not a reference, so the record never
 * blocks a member delete (which removes it best-effort afterwards).
 *
 * Written ONLY by `app/utils/memberActivityCommit.ts`; read only by `memberActivityRead.ts` and the «Visto por
 * servicio» doors. NOT editable content: hidden and read-only in the Studio, never authored by hand.
 */
export const memberActivity = defineType({
  name: "memberActivity",
  title: "Member activity (internal)",
  type: "document",
  hidden: true,
  readOnly: true,
  description: "Interno: la actividad de un miembro en Backstage. No editar ni borrar a mano.",
  fields: [
    { name: "member", title: "Miembro (id)", type: "string" },
    { name: "webDays", title: "Días en la web", type: "array", of: [{ type: "string" }] },
    { name: "appDays", title: "Días en el iPhone", type: "array", of: [{ type: "string" }] },
    {
      name: "views",
      title: "Servicios abiertos",
      type: "array",
      of: [
        {
          type: "object",
          name: "memberActivityView",
          fields: [
            { name: "role", title: "Servicio (id)", type: "string" },
            { name: "firstAt", title: "Primera vez", type: "datetime" },
            { name: "lastAt", title: "Última vez", type: "datetime" },
            { name: "web", title: "Web", type: "boolean" },
            { name: "app", title: "iPhone", type: "boolean" },
          ],
        },
      ],
    },
    { name: "availabilityChanges", title: "Cambios de disponibilidad", type: "array", of: [{ type: "string" }] },
    { name: "noticeSeenAt", title: "Vio el aviso", type: "datetime" },
    // MA2 (spec 2026-12-13-member-activity-avisos-design.md D2, D4).
    { name: "noticeSeenVersion", title: "Versión del aviso que vio", type: "number" },
    {
      name: "noticeReads",
      title: "Avisos abiertos",
      type: "array",
      of: [
        {
          type: "object",
          name: "memberActivityNoticeRead",
          fields: [
            { name: "notice", title: "Aviso (id)", type: "string" },
            { name: "at", title: "Abierto", type: "datetime" },
          ],
        },
      ],
    },
    {
      name: "noticeTrackingSince",
      title: "Lecturas registradas desde",
      type: "array",
      of: [
        {
          type: "object",
          name: "memberActivityNoticeTracking",
          fields: [
            { name: "origin", title: "Origen", type: "string" },
            { name: "at", title: "Desde", type: "datetime" },
          ],
        },
      ],
    },
    {
      name: "noticeMarks",
      title: "«Marcar todo como leído»",
      type: "array",
      of: [
        {
          type: "object",
          name: "memberActivityNoticeMark",
          fields: [
            { name: "origin", title: "Origen", type: "string" },
            { name: "through", title: "Hasta", type: "datetime" },
            { name: "at", title: "Marcado", type: "datetime" },
          ],
        },
      ],
    },
    { name: "updatedAt", title: "Actualizado", type: "datetime" },
  ],
  preview: {
    select: { updatedAt: "updatedAt" },
    prepare(sel: { updatedAt?: string }) {
      return { title: "Actividad de un miembro", subtitle: sel.updatedAt ?? "sin fecha" };
    },
  },
});
