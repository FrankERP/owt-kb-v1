"use client";

// Error boundary for the client route group. Without this, a failed request-
// time data fetch (e.g. a Sanity/network hiccup) would drop the user on
// Next.js's unstyled default error page with no way back. Renders an on-brand,
// Spanish fallback with a retry action and a link home.

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import Button from "../components/ui/Button";
import QuietState from "@/app/components/ui/QuietState";
import { revealProps } from "../utils/reveal";

export default function Error({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  /** Reads the page again from the server; `reset` would only draw the same failure. */
  retry: () => void;
}) {
  // A link to the page already on screen changes nothing: on Inicio only the retry can help.
  const onHome = usePathname() === "/";
  useEffect(() => {
    console.error("[client] page error:", error);
  }, [error]);

  return (
    <div className="flex min-h-[70svh] flex-col items-center justify-center" {...revealProps(0)}>
      <QuietState as="h1" failed text="No pudimos cargar esta página.">
        <div className="flex flex-col items-center gap-2">
          <Button variant="primary" onClick={retry}>Intentar de nuevo</Button>
          {!onHome && <Button variant="ghost" size="lg" href="/">Ir al inicio</Button>}
        </div>
      </QuietState>
    </div>
  );
}
