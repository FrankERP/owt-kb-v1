// Soporte de Backstage — the support URL of the App Store listing. Fixed text, no reads (see `../layout.tsx`).

import type { Metadata } from "next";
import { PUBLIC_CONTACT_EMAIL } from "../publicContact";

export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "Soporte · Backstage",
  description: "Ayuda para entrar y usar Backstage, la app de los equipos de servicio de Oasis.",
};

export default function SupportPage() {
  return (
    <article className="space-y-6">
      <header className="space-y-2">
        <p className="font-label text-sm uppercase tracking-wide text-ink-muted">Backstage · Oasis</p>
        <h1 className="font-display text-3xl">Soporte</h1>
      </header>

      <p>
        Backstage es la app de los equipos de servicio de Oasis (Alabanza, Kids y Jóvenes): ahí ves tus servicios,
        las canciones y mezclas para ensayar, marcas tu disponibilidad y recibes avisos.
      </p>

      <section className="space-y-2">
        <h2 className="font-display text-xl">¿Cómo consigo una cuenta?</h2>
        <p>
          Las cuentas las crea un administrador de tu equipo; no hay registro abierto. Si sirves en Oasis y todavía
          no tienes cuenta, pídesela a tu líder.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-xl">No puedo entrar</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>Entra con el mismo correo que tu líder registró, con Google o con tu contraseña.</li>
          <li>Si olvidaste tu contraseña, pide a un administrador que te asigne una nueva.</li>
          <li>Si la app dice «Tu acceso está desactivado», habla con tu líder.</li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-xl">No me llegan los avisos</h2>
        <p>
          Revisa en Perfil que los avisos estén encendidos y que el teléfono tenga permitidas las notificaciones de
          Backstage en Ajustes.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-xl">Privacidad y borrar tu cuenta</h2>
        <p>
          Puedes borrar tu cuenta desde la app de iPhone, iPad o Mac, en Perfil → Seguridad → Eliminar mi cuenta.
          Lo que guardamos, lo que se borra y lo que se queda está en el{" "}
          <a className="underline" href="/privacidad">
            aviso de privacidad
          </a>
          .
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-xl">Contacto</h2>
        <p>
          Escríbenos a{" "}
          <a className="underline" href={`mailto:${PUBLIC_CONTACT_EMAIL}`}>
            {PUBLIC_CONTACT_EMAIL}
          </a>
          .
        </p>
      </section>
    </article>
  );
}
