// Aviso de privacidad de Backstage — the privacy policy URL of the App Store listing.
// Fixed text, no reads (see `../layout.tsx`). Keep it true to what the app does: when a feature starts
// collecting something new, or the account deletion (ADR-0096) changes what it erases or keeps, this page
// changes in the same delivery (docs/MOBILE.md «Native apps — App Store»). The responsible party and its
// address live in `../publicContact.ts`.

import type { Metadata } from "next";
import { PUBLIC_CONTACT_EMAIL, RESPONSIBLE_ADDRESS, RESPONSIBLE_NAME } from "../publicContact";

export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "Privacidad · Backstage",
  description: "Qué datos guarda Backstage, para qué y cómo pedir que se borren.",
};

const UPDATED = "27 de diciembre de 2026";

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
        las apps de iPhone, iPad, Mac y Android. Solo pueden entrar personas a las que un administrador del equipo les
        creó una cuenta.
      </p>

      <section className="space-y-2">
        <h2 className="font-display text-xl">Quién es responsable de tus datos</h2>
        <p>
          {RESPONSIBLE_NAME}, con domicilio en {RESPONSIBLE_ADDRESS}, es responsable de tus datos personales en
          Backstage. Para cualquier tema de privacidad puedes escribir a{" "}
          <a className="underline" href={`mailto:${PUBLIC_CONTACT_EMAIL}`}>
            {PUBLIC_CONTACT_EMAIL}
          </a>
          .
        </p>
      </section>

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
          administradores ven tu actividad. Para resolver problemas, los superadministradores pueden ver Backstage
          como lo ve una persona del equipo, y en ese momento ven lo mismo que esa persona. Nadie fuera de Oasis
          tiene acceso a tu cuenta.
        </p>
        <p>
          Para funcionar, Backstage usa servicios de otras empresas que guardan o procesan datos por nosotros: Sanity
          (base de datos), Vercel (servidores), Google (entrar con Google, Gmail para mandar los correos, Firebase
          para los avisos en el teléfono y Google Cloud para el planeador automático de servicios), Apple (los
          avisos en el iPhone pasan por su servicio) y Anthropic, cuyo asistente de inteligencia artificial pueden usar los
          administradores dentro de Backstage para planear y que lee los datos del equipo necesarios para
          responder. Además, los administradores pueden conectar su propio asistente, como Claude (de Anthropic) o
          ChatGPT (de OpenAI), que también puede leer los datos del equipo que necesite. Cuando abres un video de
          tutorial de YouTube dentro de Backstage, tu teléfono o navegador se conecta a YouTube (de Google). Si te
          suscribes al calendario o descargas tus servicios, tu app de calendario (como la de Google o la de Apple)
          guarda una copia de los servicios y reuniones que ya puedes ver en Backstage, con los nombres de quienes
          sirven.
        </p>
        <p>
          Cuando alguien pone una contraseña nueva, Backstage le pregunta al servicio Have I Been Pwned si ya apareció en
          filtraciones de otros sitios. Solo le manda cinco caracteres de un código que se saca de la contraseña: nunca la
          contraseña, ni tu nombre, ni tu correo. Para frenar a quien intente adivinar contraseñas, contamos los intentos
          fallidos que llegan desde una misma conexión, sin guardar la dirección de esa conexión.
        </p>
        <p>
          Estas empresas guardan los datos en servidores fuera de México, en Estados Unidos y en Europa. Al usar
          Backstage, tus datos se envían a esos servidores solo para los fines de este aviso.
        </p>
        <p>
          Tus datos personales (nombre, correo, foto, disponibilidad y demás) se guardan en documentos privados
          que solo Backstage puede leer. Otra parte de la base de datos se puede leer sin entrar a Backstage: el
          catálogo de canciones, los servicios con las personas como códigos internos que no dicen quién es nadie,
          y las notas para el equipo que se escriben en los servicios y en las propuestas de canciones. Por eso
          esas notas no deben llevar datos personales.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-xl">Cuánto tiempo los guardamos</h2>
        <p>
          Mientras exista tu cuenta (abajo dice qué pasa cuando la borras). Los avisos se borran solos después de
          400 días. Los servicios en los que participaste forman parte del historial del equipo.
        </p>
        <p>
          Cada noche se guarda una copia de respaldo privada de la base de datos en Vercel, por si algo se pierde o se
          borra por error. Cada copia se borra sola, normalmente a los 30 días.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-xl">Borrar tu cuenta y tus datos</h2>
        <p>
          Puedes borrar tu cuenta tú mismo desde la app de iPhone, iPad o Mac, en Perfil → Seguridad → Eliminar mi
          cuenta. Te pedimos volver a entrar si hace rato que no lo haces, para confirmar que eres tú.
        </p>
        <p>
          Al borrarla se eliminan tu nombre, tu alias, tu correo, tu contraseña, tu foto, la copia de respaldo de tu perfil, tu
          disponibilidad y sus notas, tus preferencias, tu registro de entradas y de actividad, los avisos que
          leíste y los teléfonos registrados para avisos, y quedas fuera de las reglas del planeador. Tu sesión se
          cierra y ya no puedes volver a entrar con esa cuenta.
        </p>
        <p>
          Algunas cosas se quedan porque forman parte del historial del equipo, ya sin tu nombre: en los servicios
          pasados y en los que ya tenías asignados tu lugar aparece como «Exmiembro», los mensajes y las
          propuestas de canciones que escribiste siguen ahí, se guarda a qué ministerio pertenecías, y los días
          que marcaste como no disponible siguen en los registros del reparto de servicios de cada mes. Los textos de los avisos que te mandamos se borran solos después de 400 días, y
          la base de datos guarda un historial de cambios que se borra solo después de un tiempo. En las copias de respaldo
          tus datos siguen hasta que esas copias se borran, normalmente a los 30 días.
        </p>
        <p>
          Si eres superadministrador, primero otro superadministrador tiene que quitarte ese papel; así el equipo
          nunca se queda sin quien lo administre.
        </p>
        <p>
          Si no tienes iPhone, iPad o Mac, escribe a{" "}
          <a className="underline" href={`mailto:${PUBLIC_CONTACT_EMAIL}`}>
            {PUBLIC_CONTACT_EMAIL}
          </a>
          . Desactivamos tu acceso enseguida. Por ahora el borrado completo solo se hace desde la app de Apple:
          puedes entrar una vez con tu cuenta en cualquier iPhone, iPad o Mac y borrarla ahí, y te ayudamos a
          hacerlo. Mientras no se borre, tu cuenta queda desactivada y sus datos guardados.
        </p>
        <p>
          También puedes escribir para pedir acceso a tus datos, corregirlos, cancelarlos u oponerte a su uso.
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
