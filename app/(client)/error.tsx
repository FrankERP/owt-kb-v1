"use client";

// Error boundary for the client route group. Without this, a failed request-
// time data fetch (e.g. a Sanity/network hiccup) would drop the user on
// Next.js's unstyled default error page with no way back. Renders an on-brand,
// Spanish fallback with a retry action and a link home.

import { useEffect } from "react";
import StatusScreen from "@/app/components/StatusScreen";
import Button from "@/app/components/ui/Button";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[client] page error:", error);
  }, [error]);

  return (
    <StatusScreen
      title="Algo salió mal"
      lede="No pudimos cargar esta página. Puede ser un problema temporal de conexión."
      detail="Intenta de nuevo en un momento o vuelve al inicio."
    >
      <Button variant="primary" size="lg" className="w-full" onClick={reset}>
        Reintentar
      </Button>
      <Button variant="secondary" size="lg" className="w-full" href="/">
        Ir al inicio
      </Button>
    </StatusScreen>
  );
}
