// The five per-type email switches' rows — field, label, hint, adminOnly — the ONE copy of their words.
// Moved out of the "use client" `EmailPrefToggles.tsx` (N-PE1 A3) so a server door can read them (a Server
// module may not use a value from a client module); the component imports and re-exports them, unchanged.

import { NOTIFY_PREF_FIELD, type NotifyKind } from "@/app/utils/notifyPrefs";

export interface EmailPrefRow {
  kind: NotifyKind;
  field: (typeof NOTIFY_PREF_FIELD)[NotifyKind];
  label: string;
  hint: string;
  /**
   * The row gates emails that only ever go to an admin audience, so it is hidden
   * from anyone else. Both proposal emails resolve their recipients with
   * `role in ["super-admin","admin"]` (`proposalNotify.ts`, and
   * `ADMIN_RECIPIENTS_QUERY` in `outboxSweep.ts`), so a plain member was being
   * shown a switch that could never change anything they receive.
   */
  adminOnly?: boolean;
}

export const EMAIL_PREF_ROWS: EmailPrefRow[] = [
  {
    kind: "assigned",
    field: NOTIFY_PREF_FIELD.assigned,
    label: "Nuevas asignaciones",
    hint: "Cuando te asignan a un servicio o a una reunión de Jóvenes, el recordatorio un día antes de servir y los recordatorios de las reuniones.",
  },
  {
    kind: "removed",
    field: NOTIFY_PREF_FIELD.removed,
    label: "Avisos de baja",
    hint: "Cuando ya no participas en un servicio.",
  },
  {
    kind: "roleChanged",
    field: NOTIFY_PREF_FIELD.roleChanged,
    label: "Cambios de rol",
    hint: "Cuando cambia tu rol dentro de un servicio.",
  },
  {
    kind: "setlist",
    field: NOTIFY_PREF_FIELD.setlist,
    label: "Setlist",
    hint: "Cuando el setlist queda listo o cambia.",
  },
  {
    kind: "proposals",
    field: NOTIFY_PREF_FIELD.proposals,
    label: "Propuestas",
    hint: "Mensajes de la propuesta y propuestas nuevas.",
    adminOnly: true,
  },
];
