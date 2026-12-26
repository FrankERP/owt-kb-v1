"use client";

// Error boundary for the client route group. Without this, a failed request-
// time data fetch (e.g. a Sanity/network hiccup) would drop the user on
// Next.js's unstyled default error page with no way back. Renders an on-brand,
// Spanish fallback with a retry action and a link home.

import { useEffect } from "react";
import Button from "../components/ui/Button";
import QuietState from "@/app/components/ui/QuietState";
import { revealProps } from "../utils/reveal";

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
    <div className="flex min-h-[70svh] flex-col items-center justify-center" {...revealProps(0)}>
      <QuietState as="h1" failed text="No pudimos cargar esta página.">
        <Button variant="primary" onClick={reset}>Intentar de nuevo</Button>
      </QuietState>
    </div>
  );
}
