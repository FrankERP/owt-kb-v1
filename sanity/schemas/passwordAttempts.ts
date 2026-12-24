import { defineType } from "sanity";

/**
 * Internal: one member's password-change attempt counter (N-PF1 D4).
 *
 * `_id` is `passwordAttempts.<memberId>` — dotted, so an untokened read never serves it. It holds
 * no secret and no personal data beyond a count and a time. Written ONLY by
 * `app/utils/memberPasswordCommit.ts`: each attempt to change a password that has a stored hash
 * reserves one count BEFORE the compare (a plain `create` for the first, `ifRevisionId` after), five
 * per 15-minute window; a successful change resets the count to 0. Never deleted by the writer, so
 * the absent state happens once per member (a `createIfNotExists` there would never conflict).
 *
 * Since 2026-12-23 it also carries `sessionsValidAfter` (`app/utils/accountStepUp.ts`): the instant a
 * password change or reset ended the person's earlier sessions. `getMemberAccess` reads it, and the
 * web session `jwt` callback drops a session that signed in before it. Here and not on the member so
 * no member schema changes, and account deletion already removes this document.
 *
 * NOT editable content: hidden and read-only in the Studio, never authored by hand.
 */
export const passwordAttempts = defineType({
  name: "passwordAttempts",
  title: "Password attempts (internal)",
  type: "document",
  hidden: true,
  readOnly: true,
  description: "Interno: intentos de cambio de contraseña de un miembro. No editar ni borrar a mano.",
  fields: [
    {
      name: "member",
      title: "Miembro",
      type: "reference",
      to: [{ type: "teamMembers" }],
      weak: true,
    },
    { name: "count", title: "Intentos en la ventana", type: "number" },
    { name: "windowStart", title: "Inicio de la ventana", type: "datetime" },
    { name: "sessionsValidAfter", title: "Sesiones válidas desde", type: "datetime" },
  ],
  preview: {
    select: { name: "member.member_name", count: "count" },
    prepare(sel: { name?: string; count?: number }) {
      return { title: sel.name ?? "(sin miembro)", subtitle: `${sel.count ?? 0} intentos` };
    },
  },
});
