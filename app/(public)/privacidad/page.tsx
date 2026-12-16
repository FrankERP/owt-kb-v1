// Aviso de privacidad de Backstage — the privacy policy URL of the App Store listing.
// Fixed text, no reads (see `../layout.tsx`). Keep it true to what the app does: when a feature starts
// collecting something new, or the account deletion in the app ships, this page changes in the same
// delivery (docs/MOBILE.md «Native apps — App Store»).

import type { Metadata } from "next";
import { PUBLIC_CONTACT_EMAIL } from "../publicContact";

export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "Privacidad · Backstage",
  description: "Qué datos guarda Backstage, para qué y cómo pedir que se borren.",
};

const UPDATED = "15 de diciembre de 2026";

export default function PrivacyPage() {
  return (
    <article className="space-y-6">
      <header className="space-y-2">
        <p className="font-label text-sm uppercase tracking-wide text-ink-muted">Backstage · Oasis</p>
        <h1 className="font-display text-3xl">Aviso de privacidad</h1>
        <p className="text-sm text-ink-muted">Actualizado el {UPDATED}.</p>
      </header>

      <p>
        Backstage es la herramienta interna de los equipos de servicio de Oasis (Alabanza, Kids y Jóvenes): con
        ella se organizan los servicios, los ensayos y la disponibilidad de cada persona. Funciona en la web y en
        las apps de iPhone, iPad y Android. Solo pueden entrar personas a las que un administrador del equipo les
        creó una cuenta.
      </p>

      <section className="space-y-2">
        <h2 className="font-display text-xl">Qué datos guardamos</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>Tu nombre, tu alias si lo pones, tu correo y tu foto de perfil (la que subes o la de tu cuenta de Google si entras con Google).</li>
          <li>Tu contraseña, guardada solo como un código cifrado que nadie puede leer, si entras con correo y contraseña.</li>
          <li>Tu ministerio, tu papel en el equipo, los instrumentos o voces con los que sirves y los servicios a los que te asignan.</li>
          <li>Las fechas en que dices que no puedes servir y las notas que escribes con ellas.</li>
          <li>Los mensajes que escribes en los servicios y en las propuestas de canciones.</li>
          <li>Tus preferencias: avisos por correo y en el teléfono, tema de color y calendario.</li>
          <li>Tu actividad en Backstage: cuándo entras, desde la web o la app, qué servicios abres, cuándo cambias tu disponibilidad y qué avisos lees.</li>
          <li>Si usas la app, un identificador del teléfono para mandarte avisos.</li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-xl">Para qué los usamos</h2>
        <p>
          Solo para que el equipo funcione: armar los servicios, avisarte de tus asignaciones y cambios, repartir los
          servicios de forma justa y que los líderes sepan quién vio la información. No hay publicidad, no
          vendemos ni rentamos datos y no te seguimos en otras apps o sitios.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-xl">Quién los ve</h2>
        <p>
          Las demás personas del equipo ven tu nombre, tu foto y los servicios en los que participas. Los
          administradores y los líderes de tu ministerio ven además tu disponibilidad, para planear, y los
          administradores ven tu actividad. Nadie fuera de Oasis tiene acceso a tu cuenta.
        </p>
        <p>
          Para funcionar, Backstage usa servicios de otras empresas que guardan o procesan datos por nosotros: Sanity
          (base de datos), Vercel (servidores), Google (entrar con Google y Firebase para los avisos en el teléfono),
          un servicio de correo para mandar avisos, y Anthropic, cuyo asistente de inteligencia artificial pueden
          usar los administradores dentro de Backstage para planear y que lee los datos del equipo necesarios para
          responder. Además, los administradores pueden conectar su propio asistente, como Claude (de Anthropic) o
          ChatGPT (de OpenAI), que también puede leer los datos del equipo que necesite.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-xl">Cuánto tiempo los guardamos</h2>
        <p>
          Mientras tengas cuenta, o hasta que nos pidas borrarla. Los avisos se borran solos después de 400 días. Los
          servicios en los que ya participaste forman parte del historial del equipo.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-xl">Borrar tu cuenta y tus datos</h2>
        <p>
          Puedes pedir que borremos tu cuenta escribiendo a{" "}
          <a className="underline" href={`mailto:${PUBLIC_CONTACT_EMAIL}`}>
            {PUBLIC_CONTACT_EMAIL}
          </a>
          . Desactivamos tu acceso enseguida y te respondemos con lo que borramos. Si ya participaste en servicios,
          esos servicios se quedan en el historial del equipo. También puedes escribir para pedir acceso a tus
          datos, corregirlos, cancelarlos u oponerte a su uso.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-xl">Contacto</h2>
        <p>
          Cualquier duda sobre este aviso:{" "}
          <a className="underline" href={`mailto:${PUBLIC_CONTACT_EMAIL}`}>
            {PUBLIC_CONTACT_EMAIL}
          </a>
          .
        </p>
      </section>
    </article>
  );
}
