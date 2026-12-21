import { defineType, type Rule } from "sanity";
import { INSTRUMENT_SEAT_OPTIONS } from "./instrumentSeats";
import {
  ASSIGNABLE_MINISTRY_IDS,
  LEVELED_MINISTRY_IDS,
  MINISTRIES,
  MINISTRY_LEVELS,
  WORSHIP_ROLE_NEEDS_WORSHIP,
  worshipRoleWithoutWorship,
} from "../../app/ministries";

const MINISTRY_LEVEL_TITLE = { member: "Miembro", leader: "Líder", admin: "Admin" } as const;
/** Every leveled ministry's groups, for both «Grupos» and «Grupos que lidera». */
const LEVELED_GROUP_OPTIONS = LEVELED_MINISTRY_IDS.flatMap((id) =>
  MINISTRIES[id].groups.map((g) => ({ title: g.name, value: g.id })),
);

/**
 * Every member field, as the Studio has always described them. Since the member private data move
 * (plan 2026-12-16-member-private-data, ADR-0095) these definitions describe `memberPrivate`, where
 * the data lives; `teamMembers` is a public stub that keeps them only hidden and read-only so the
 * Studio does not offer a second, unguarded write path into private data.
 */
export const MEMBER_FIELD_DEFS = [
    {
      name: "member_name",
      title: "Member Name",
      type: "string",
    },
    {
      name: "slug",
      title: "Slug",
      type: "slug",
      options: {
        source: "member_name",
        maxLength: 96,
      },
    },
    {
      name: "alias",
      title: "Alias",
      type: "string",
    },
    {
      name: "email",
      title: "Email",
      type: "string",
      description: "Must match the SSO provider email exactly (case-insensitive lookup).",
      validation: (Rule: any) => Rule.email(),
    },
    {
      name: "role",
      title: "App Role",
      type: "string",
      options: {
        list: [
          { title: "Super Admin", value: "super-admin" },
          { title: "Admin", value: "admin" },
          { title: "Content Editor", value: "content-editor" },
          { title: "Member", value: "member" },
        ],
        layout: "radio",
      },
      initialValue: "member",
      // The Studio is the second writer of `role` and `ministries`, so it enforces
      // the members API's rule too (ADR-0075): `requireActiveManager` reads `role`
      // alone, and an admin or editor outside Alabanza would still be a worship
      // admin. An error blocks publishing.
      validation: (rule: Rule) =>
        rule.custom((role, context) =>
          worshipRoleWithoutWorship(role, context.document?.ministries) ? WORSHIP_ROLE_NEEDS_WORSHIP : true,
        ),
    },
    {
      name: "disabled",
      title: "Acceso deshabilitado",
      type: "boolean",
      initialValue: false,
      description: "Si está activo, este miembro pierde el acceso a la app en segundos (kill switch). Reversible.",
    },
    {
      name: "ministries",
      title: "Ministerios (membresía)",
      type: "array",
      of: [{ type: "string" }],
      // From the registry's ASSIGNABLE list, never ALL: a ministry the app can read
      // but not yet store is not offered here either (ADR-0075).
      options: {
        list: ASSIGNABLE_MINISTRY_IDS.map((id) => ({ title: MINISTRIES[id].name, value: id })),
      },
      description:
        "Ministerios a los que pertenece este miembro. VACÍO o ausente = solo Alabanza (comportamiento legado; NO rellenar en masa).",
    },
    {
      // Level, groups and led groups in a LEVELED ministry (Jóvenes), ADR-0075/0085. Read-only here:
      // its one writer is the members API, which also requires the ministry in
      // `ministries` (a level without membership grants nothing). `_key` is the
      // ministry id, so one person has at most one item per ministry.
      name: "ministryRoles",
      title: "Nivel por ministerio",
      type: "array",
      readOnly: true,
      of: [
        {
          type: "object",
          name: "ministryRole",
          fields: [
            {
              name: "ministry",
              title: "Ministerio",
              type: "string",
              options: { list: LEVELED_MINISTRY_IDS.map((id) => ({ title: MINISTRIES[id].name, value: id })) },
            },
            {
              name: "level",
              title: "Nivel",
              type: "string",
              options: { list: MINISTRY_LEVELS.map((l) => ({ title: MINISTRY_LEVEL_TITLE[l], value: l })) },
            },
            {
              name: "groups",
              title: "Grupos",
              type: "array",
              of: [{ type: "string" }],
              options: { list: LEVELED_GROUP_OPTIONS },
            },
            {
              // The groups this person LEADS, a subset of «Grupos»; only on a leader
              // (plan 2026-11-11-jovenes-per-group-leadership, ADR-0085). Read through
              // `ledGroupsIn`, never on its own: the read also needs level = leader.
              name: "leaderOf",
              title: "Grupos que lidera",
              type: "array",
              of: [{ type: "string" }],
              options: { list: LEVELED_GROUP_OPTIONS },
            },
          ],
          preview: { select: { title: "ministry", subtitle: "level" } },
        },
      ],
      description: "Solo lectura: se edita desde Personas (super-admin).",
    },
    {
      // `worship` is deliberately NOT offered here — worship management stays with the
      // legacy `admin`/`content-editor` roles, and no guard reads a "worship" entry in
      // this field. Offering it would create a second worship-admin path nothing honours.
      name: "managesMinistries",
      title: "Administra ministerios",
      type: "array",
      of: [{ type: "string" }],
      options: {
        list: [{ title: "Oasis Kids", value: "kids" }],
      },
      description:
        "Otorga administración del ministerio nombrado (p. ej. planear el rol de Kids). NO implica membresía ni acceso de Alabanza. Solo super-admin edita este campo.",
    },
    {
      // NO `initialValue` — deliberate, and the neighbouring prefs below all have one.
      // An unset `themePref` is the load-bearing signal Child F's staged rollout reads:
      // "this member has never chosen", as distinct from "this member chose dark". An
      // initialValue would stamp every document on creation and empty F's cohort before
      // F begins. Guarded by themePrefSchema.test.ts.
      //
      // `hidden` keeps it out of Studio's member form (invariant 13 / D11) — a theme is
      // a client preference, not something an admin sets on someone's behalf, which is
      // the same reasoning behind PATCH /api/me/theme's 403 under impersonation.
      name: "themePref",
      title: "Theme preference (member-set)",
      type: "string",
      hidden: true,
    },
    {
      name: "deviceTokens",
      title: "Device push tokens",
      type: "array",
      hidden: true,
      of: [{
        type: "object",
        fields: [
          { name: "token", type: "string" },
          { name: "platform", type: "string" },
          { name: "updatedAt", type: "datetime" },
        ],
      }],
    },
    {
      name: "notifPrefs",
      title: "Preferencias de notificaciones",
      type: "object",
      fields: [
        { name: "assignments", type: "boolean", initialValue: true },
        {
          name: "email",
          title: "Asignaciones por correo",
          type: "boolean",
          initialValue: true,
          description: "Recibir asignaciones por correo electrónico.",
        },
        {
          name: "emailAssigned",
          title: "Nuevas asignaciones por correo",
          type: "boolean",
          initialValue: true,
        },
        {
          name: "emailRemoved",
          title: "Avisos de baja por correo",
          type: "boolean",
          initialValue: true,
        },
        {
          name: "emailRoleChanged",
          title: "Cambios de rol por correo",
          type: "boolean",
          initialValue: true,
        },
        {
          name: "emailSetlist",
          title: "Setlist por correo",
          type: "boolean",
          initialValue: true,
        },
        {
          name: "emailProposals",
          title: "Propuestas por correo",
          type: "boolean",
          initialValue: true,
        },
        { name: "setlist", type: "string", initialValue: "all", options: { list: ["all", "assigned", "off"] } },
        { name: "proposals", type: "boolean", initialValue: true },
        { name: "reminders", type: "boolean", initialValue: true },
        // N-N2: Jóvenes' push switches (unset = on; off only when false).
        { name: "jovenesAssigned", title: "Jóvenes: te toca (push)", type: "boolean", initialValue: true },
        { name: "jovenesDates", title: "Jóvenes: cambio de fecha (push)", type: "boolean", initialValue: true },
        { name: "jovenesClasses", title: "Jóvenes: clases (push)", type: "boolean", initialValue: true },
        { name: "jovenesReminders", title: "Jóvenes: recordatorios (push)", type: "boolean", initialValue: true },
        { name: "jovenesMusic", title: "Jóvenes: piden música (push)", type: "boolean", initialValue: true },
        { name: "kidsAssigned", title: "Kids: te toca (push)", type: "boolean", initialValue: true },
      ],
    },
    {
      name: "memberType",
      title: "Tipo",
      type: "array",
      of: [{ type: "string" }],
      options: {
        list: [
          { title: "Voz", value: "voz" },
          { title: "Instrumento", value: "instrumento" },
          { title: "FOH", value: "foh" },
          { title: "Líder Domingo", value: "sunday_lead" },
          { title: "Líder Sábado", value: "saturday_lead" },
          { title: "Soporte", value: "support" },
        ],
        layout: "grid",
      },
      description: "Determina en qué secciones puede aparecer este miembro. Combinar Voz + subtipo de liderazgo para los pools del solver.",
    },
    {
      name: "instruments",
      title: "Instrumentos",
      type: "array",
      of: [{ type: "string" }],
      options: {
        list: INSTRUMENT_SEAT_OPTIONS.map((value) => ({ title: value, value })),
        layout: "grid",
      },
      hidden: ({ document }: { document?: Record<string, unknown> }) =>
        !((document?.memberType as string[] | undefined) ?? []).includes("instrumento"),
      description:
        "Qué instrumentos toca. Solo se lee para plazas de instrumento; vacío = no se asigna en automático.",
    },
    {
      // ADR-0078: without it, nobody holds a voice and an instrument on one service.
      name: "singsAndPlays",
      title: "Canta y toca a la vez",
      type: "boolean",
      hidden: ({ document }: { document?: Record<string, unknown> }) => {
        const types = (document?.memberType as string[] | undefined) ?? [];
        return !(types.includes("voz") && types.includes("instrumento"));
      },
      description:
        "Puede tener una voz y un instrumento en el mismo servicio (por ejemplo, dirigir y tocar guitarra). Sin marcar, el planner nunca lo permite.",
    },
    {
      name: "profilePhoto",
      title: "Profile Photo",
      type: "image",
      options: { hotspot: true },
    },
    {
      name: "googlePhotoUrl",
      title: "Google Photo URL",
      type: "string",
      hidden: true,
      description: "Synced from Google OAuth on each sign-in. Used as fallback when no custom photo is uploaded.",
    },
    {
      name: "lastSeen",
      title: "Last Seen",
      type: "datetime",
      hidden: true,
      description: "Updated automatically by the app when the member is active.",
    },
    {
      name: "passwordHash",
      title: "Password Hash (bcrypt)",
      type: "string",
      hidden: true,
      description: "Set via the admin password-setup API or CLI script. Never edit manually.",
    },
    {
      name: "unavailableDates",
      title: "Fechas no disponibles",
      type: "array",
      of: [{ type: "string" }],
      description: "ISO dates (YYYY-MM-DD) when this member is unavailable. Set by the member from /me.",
    },
    {
      name: "unavailabilityNotes",
      title: "Notas de no disponibilidad",
      type: "array",
      of: [{
        type: "object",
        fields: [
          { name: "date", type: "string", title: "Fecha (YYYY-MM-DD)" },
          { name: "note", type: "string", title: "Nota" },
        ],
      }],
      hidden: true,
      description: "Optional reasons per unavailable date. Set by the member from /me.",
    },
    {
      // AD1: set once when the person deletes their own account from the app. The profile then is an
      // anonymous «Exmiembro» placeholder; every writer refuses to bring it back (D4).
      name: "accountDeletedAt",
      title: "Cuenta eliminada por la persona",
      type: "datetime",
      readOnly: true,
      hidden: true,
    },
];

/** A field definition, frozen: the Studio shows it read-only, or not at all. */
function frozen<T extends object>(def: T, hidden: boolean): T {
  return { ...def, readOnly: true, ...(hidden ? { hidden: true } : {}) };
}

/**
 * The public stub (R1). Every member field stays declared but hidden and read-only, because a
 * not-yet-moved member still holds them until the copy; after the seal R2 keeps only
 * `privateSince`. Studio create, duplicate and every other action are removed through
 * `PROTECTED_STUDIO_TYPES`: a member is created by the app, which writes the stub and its
 * profile in one transaction.
 */
export const teamMembers = defineType({
  name: "teamMembers",
  title: "Team Members (público, solo id)",
  type: "document",
  readOnly: true,
  fields: [
    {
      name: "privateSince",
      title: "Datos movidos a privado",
      type: "datetime",
      readOnly: true,
      description: "Cuándo se movieron los datos de esta persona a su perfil privado. Los datos se editan en la app.",
    },
    ...MEMBER_FIELD_DEFS.map((def) => frozen(def, true)),
  ],
});

/**
 * The member's profile (`memberPrivate.<member _id>`, dotted: tokened reads only). Read-only in
 * the Studio: its one writer is `app/utils/memberPrivateWrite.ts`. `passwordHash` stays hidden.
 * `profilePhoto` (a public asset) is replaced by `photo`, which points at `memberPhoto.<id>`.
 */
export const memberPrivate = defineType({
  name: "memberPrivate",
  title: "Perfiles de miembros (privado)",
  type: "document",
  readOnly: true,
  fields: [
    { name: "memberId", title: "Id del miembro", type: "string", readOnly: true },
    ...MEMBER_FIELD_DEFS.filter((def) => def.name !== "profilePhoto").map((def) =>
      frozen(def, def.name === "passwordHash"),
    ),
    {
      name: "photo",
      title: "Foto",
      type: "object",
      readOnly: true,
      fields: [
        { name: "key", title: "Clave de la URL", type: "string" },
        { name: "sha256", title: "sha256", type: "string" },
        { name: "updatedAt", title: "Actualizada", type: "datetime" },
      ],
    },
  ],
  preview: {
    select: { title: "member_name", subtitle: "memberId" },
  },
});

/** A member's uploaded photo bytes (`memberPhoto.<id>`): read only by the photo route. */
export const memberPhoto = defineType({
  name: "memberPhoto",
  title: "Fotos de miembros (interno)",
  type: "document",
  hidden: true,
  readOnly: true,
  fields: [
    { name: "memberId", title: "Id del miembro", type: "string" },
    { name: "key", title: "Clave de la URL", type: "string" },
    { name: "contentType", title: "Tipo", type: "string" },
    { name: "data", title: "Bytes (base64)", type: "text", hidden: true },
    { name: "sha256", title: "sha256", type: "string" },
    { name: "updatedAt", title: "Actualizada", type: "datetime" },
  ],
});

/** The copy's backup of a member document as it was read (`memberPrivateBackup.<id>`). Written once. */
export const memberPrivateBackup = defineType({
  name: "memberPrivateBackup",
  title: "Respaldos de miembros (interno)",
  type: "document",
  hidden: true,
  readOnly: true,
  fields: [
    { name: "memberId", title: "Id del miembro", type: "string" },
    { name: "takenAt", title: "Tomado", type: "datetime" },
    { name: "sourceRev", title: "Revisión leída", type: "string" },
    { name: "snapshot", title: "Copia", type: "text", hidden: true },
  ],
});
