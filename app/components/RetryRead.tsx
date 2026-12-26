"use client";

// The one action of a page whose server read failed (`QuietState`): asks the server for the page
// again, without losing the scroll or the rest of the app. `done` is what keeps the focus on it while it
// loads (a button that becomes `disabled` loses it).
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import Button from "./ui/Button";

export default function RetryRead() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Button size="lg" busy={pending} done={false} busyLabel="Cargando…" onClick={() => startTransition(() => router.refresh())}>
      Intentar de nuevo
    </Button>
  );
}
