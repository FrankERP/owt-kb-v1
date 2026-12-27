// Backstage para Android — where the APK is handed out (ADR-0105). Frank shares this link by WhatsApp; anyone with it
// may download the APK, but nothing opens without an Oasis account (the app signs in like the web). The app's
// «Hay una versión nueva» strip and its «Actualiza Backstage» button open this page too.
//
// Like the other public pages it reads no session, cookie, header, env or Sanity (see `../layout.tsx`). Its one read is
// backstage.json from GitHub Releases, through Next's data cache (`./androidRelease.ts`, the only fetch the guard in
// `../__tests__/publicPagesStatic.test.ts` allows): the page is prerendered and made again at most every five minutes.
// Without a release (or without GitHub) it still shows the button, only without the version line and the APK's hash.
// Not indexed, and in no sitemap: it is for the team, passed hand to hand.

import type { Metadata } from "next";
import {
  ANDROID_APK_URL,
  ANDROID_CERT_SHA256,
  IOS_APP_STORE_URL,
  readAndroidRelease,
  versionLine,
} from "./androidRelease";

export const dynamic = "force-static";
// A literal, as Next requires for segment config; a test keeps it equal to RELEASE_REVALIDATE_SECONDS.
export const revalidate = 300;

export const metadata: Metadata = {
  title: "Backstage para Android",
  description: "Descarga la app de Backstage para tu teléfono o tablet Android.",
  robots: { index: false, follow: false },
};

const BUTTON =
  "flex w-full items-center justify-center rounded-full border border-brand-edge bg-brand px-6 py-4 text-center text-lg font-semibold text-on-brand hover:bg-brand/85";

export default async function AndroidPage() {
  const release = await readAndroidRelease();
  return (
    <article className="space-y-8">
      <header className="space-y-2">
        <p className="font-label text-sm uppercase tracking-wide text-ink-muted">Backstage · Oasis</p>
        <h1 className="font-display text-3xl">Backstage para Android</h1>
        <p>
          La app de los equipos de servicio de Oasis (Alabanza, Kids y Jóvenes) para tu teléfono o tablet Android. Entras
          con la misma cuenta de Backstage que ya usas.
        </p>
      </header>

      <section className="space-y-3">
        <a className={BUTTON} href={ANDROID_APK_URL}>
          Descargar Backstage para Android
        </a>
        {release ? <p className="text-center text-sm text-ink-muted">{versionLine(release)}</p> : null}
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-xl">Cómo instalarla</h2>
        <ol className="list-decimal space-y-2 pl-5">
          <li>Toca «Descargar Backstage para Android». Si Chrome pregunta si quieres descargar el archivo, dile que sí.</li>
          <li>
            Cuando termine, toca «Abrir». La primera vez, Android te pide permiso para «Instalar apps desconocidas»: es
            porque la app no viene de la Play Store. Toca «Configuración», activa «Permitir de esta fuente» para Chrome y
            regresa. Solo se pide una vez.
          </li>
          <li>Toca «Instalar» y luego «Abrir».</li>
          <li>Entra con tu cuenta de Backstage, la misma de la web.</li>
        </ol>
        <p className="text-sm text-ink-muted">
          Si no ves «Abrir», busca el archivo backstage.apk en la app Archivos, en Descargas, y tócalo.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-xl">Para actualizarla</h2>
        <p>
          Cuando haya una versión nueva, la app te avisa. Descárgala de esta misma página e instálala igual: se instala
          encima de la que tienes y no pierdes nada, ni tu sesión ni lo guardado.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-xl">¿Necesito una cuenta?</h2>
        <p>
          Sí. Cualquiera puede descargar la app, pero solo entran las personas a las que un administrador de su equipo les
          creó una cuenta. Si sirves en Oasis y no tienes cuenta, pídesela a tu líder.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-xl">¿Tienes iPhone o iPad?</h2>
        <p>
          Esta página es solo para Android. En iPhone o iPad, descarga Backstage desde la{" "}
          <a className="underline" href={IOS_APP_STORE_URL}>
            App Store
          </a>
          .
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-xl">Para revisar que es la nuestra</h2>
        <p className="text-sm text-ink-muted">
          Si sabes revisar una app, estos son sus datos. La huella del certificado es la misma en cada versión; si un
          archivo trae otra, no es nuestro.
        </p>
        <dl className="space-y-2 text-sm">
          <div>
            <dt className="text-ink-muted">Huella del certificado (SHA-256)</dt>
            <dd className="break-all font-mono">{ANDROID_CERT_SHA256}</dd>
          </div>
          {release ? (
            <div>
              <dt className="text-ink-muted">Huella del archivo backstage.apk (SHA-256)</dt>
              <dd className="break-all font-mono">{release.sha256}</dd>
            </div>
          ) : null}
        </dl>
      </section>

      <p className="text-sm text-ink-muted">
        ¿Dudas? Revisa{" "}
        <a className="underline" href="/soporte">
          Soporte
        </a>{" "}
        o el{" "}
        <a className="underline" href="/privacidad">
          aviso de privacidad
        </a>
        .
      </p>
    </article>
  );
}
