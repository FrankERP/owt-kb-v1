"use client";

// The one action of a page whose server read failed (`QuietState`): asks the server for the page
// again, without losing the scroll or the rest of the app.
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import Button from "./ui/Button";

export default function RetryRead() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Button variant="primary" busy={pending} busyLabel="Cargando…" onClick={() => startTransition(() => router.refresh())}>
      Intentar de nuevo
    </Button>
  );
}
