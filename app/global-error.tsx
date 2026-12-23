"use client";

// The last net (Fable review 2026-12-23). `app/(client)/error.tsx` catches a page that fails, but a
// crash in a layout itself replaces the whole document, and without this file Next showed its own
// unstyled English page with no way back. The root layout is gone at this point, so no app CSS or
// fonts: plain inline styles that read in light and dark.

import { useEffect } from "react";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("[global] layout error:", error);
  }, [error]);

  return (
    <html lang="es">
      <body
        style={{
          margin: 0,
          minHeight: "100svh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 16,
          padding: 24,
          textAlign: "center",
          fontFamily: "system-ui, -apple-system, sans-serif",
          colorScheme: "light dark",
        }}
      >
        <h1 style={{ margin: 0, fontSize: 24 }}>Algo salió mal</h1>
        <p style={{ margin: 0, maxWidth: 360, opacity: 0.75 }}>
          Backstage no pudo abrirse. Puede ser un problema de conexión. Intenta de nuevo en un momento.
        </p>
        <div style={{ display: "flex", gap: 12 }}>
          <button
            type="button"
            onClick={reset}
            style={{ padding: "10px 18px", borderRadius: 10, border: "1px solid currentColor", background: "transparent", color: "inherit", font: "inherit", cursor: "pointer" }}
          >
            Intentar de nuevo
          </button>
          {/* A full reload on purpose: the layout is what failed, so a soft navigation cannot recover. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/" style={{ padding: "10px 18px", color: "inherit" }}>
            Ir al inicio
          </a>
        </div>
      </body>
    </html>
  );
}
