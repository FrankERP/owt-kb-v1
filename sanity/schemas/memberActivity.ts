import { defineType } from "sanity";

/**
 * Internal: what one member did in Backstage (MA1, spec 2026-12-13-member-activity-detail-design.md D1).
 *
 * `_id` is `memberActivity.<sha256hex(memberId)>`: dotted, so an untokened read never serves it (the dataset
 * is public). The days each surface was used, the services opened, the last availability changes and when the
 * one-time notice was seen; every list capped. `member` is a plain string, not a reference, so the record never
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
    { name: "updatedAt", title: "Actualizado", type: "datetime" },
  ],
  preview: {
    select: { updatedAt: "updatedAt" },
    prepare(sel: { updatedAt?: string }) {
      return { title: "Actividad de un miembro", subtitle: sel.updatedAt ?? "sin fecha" };
    },
  },
});
