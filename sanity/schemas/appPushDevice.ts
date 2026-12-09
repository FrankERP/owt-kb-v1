import { defineType } from "sanity";

import { APP_PUSH_DEVICE_FIELD, APP_PUSH_DEVICE_TYPE } from "../../app/appAuth/documentTypes";

/**
 * Internal native-app push device (N-P1, spec 2026-12-09 D2). One document per
 * FCM registration token, `appPushDevice.<sha256(token)>` (dotted: private): the
 * member it notifies, the app grant (sign-in) that registered it, the origin of
 * that sign-in, the platform, the token and two timestamps. Never a field on
 * `teamMembers` (public, and it would bump the member's `_rev`).
 *
 * Written only by `app/utils/appPushDeviceCommit.ts`. Hidden and read-only in
 * the Studio. Names come from the import-free `app/appAuth/documentTypes.ts`.
 */
export const appPushDevice = defineType({
  name: APP_PUSH_DEVICE_TYPE,
  title: "App push device (internal)",
  type: "document",
  hidden: true,
  readOnly: true,
  description: "Interno: un iPhone que recibe avisos. No editar ni borrar a mano.",
  fields: [
    { name: APP_PUSH_DEVICE_FIELD.member, title: "Miembro", type: "string" },
    { name: APP_PUSH_DEVICE_FIELD.grantId, title: "Sesión (grant)", type: "string" },
    { name: APP_PUSH_DEVICE_FIELD.origin, title: "Origin", type: "string" },
    { name: APP_PUSH_DEVICE_FIELD.platform, title: "Plataforma", type: "string" },
    { name: APP_PUSH_DEVICE_FIELD.token, title: "Token FCM", type: "string" },
    { name: APP_PUSH_DEVICE_FIELD.createdAt, title: "Registrado", type: "datetime" },
    { name: APP_PUSH_DEVICE_FIELD.updatedAt, title: "Último registro", type: "datetime" },
  ],
  preview: {
    select: { platform: "platform", updatedAt: "updatedAt" },
    prepare(sel: { platform?: string; updatedAt?: string }) {
      return { title: `Dispositivo ${sel.platform ?? "?"}`, subtitle: sel.updatedAt ?? "sin fecha" };
    },
  },
});
