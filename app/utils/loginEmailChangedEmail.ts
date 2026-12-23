// The notice to the OLD address when a member's login email changes (Fable review 2026-12-23,
// finding 4). Someone with a moment on an unlocked laptop could move the login to their own Google
// address; the real owner heard nothing and simply could not sign in any more. Now the old inbox is
// told, with the new address shown only in part, so the owner can tell a super-admin at once.

import { appBaseUrl } from "./assignmentEmail";
import { C, shell, td, tr } from "./emailShell";

/** «fr***@gmail.com»: enough to recognise your own address, not enough to read someone else's. */
export function maskEmail(email: string): string {
  const [user, domain] = email.split("@");
  if (!user || !domain) return "***";
  return `${user.slice(0, 2)}***@${domain}`;
}

export function buildLoginEmailChangedEmail(newEmail: string): { subject: string; html: string } {
  const subject = "Cambió el correo con el que entras a Backstage";
  const p = (text: string) =>
    `<p style="margin:0 0 12px;font:15px/1.5 system-ui,sans-serif;color:${C.ink}">${text}</p>`;
  const body = tr(td(
    p(`El correo con el que entras a Backstage ahora es <strong>${maskEmail(newEmail)}</strong>. Desde este correo ya no puedes entrar.`) +
    p("Si fuiste tú, no tienes que hacer nada.") +
    p("Si no fuiste tú, avísale hoy a un administrador del equipo para que lo regrese y cierre las sesiones abiertas."),
    { style: "padding:8px 24px 16px" },
  ));
  return { subject, html: shell(body, `${appBaseUrl()}/me`) };
}
