"use client";

import { signOut } from "next-auth/react";
import { clearThemeMirror } from "@/app/utils/themePref";
import { blackout } from "@/app/components/ui/Blackout";
import StatusScreen from "@/app/components/StatusScreen";
import Button from "@/app/components/ui/Button";

export default function NotAMemberPage() {
  return (
    <StatusScreen
      title="Acceso no autorizado"
      lede="Tu cuenta no está registrada como miembro del equipo."
      detail="Pídele a un administrador que te agregue. Si entraste con la cuenta equivocada, cierra sesión e intenta con otra."
    >
      {/* Sign out first so the wrong account is cleared — a plain link back to
          sign-in would keep the current session and just loop back here. */}
      <Button
        variant="primary"
        size="lg"
        className="w-full"
        onClick={async () => {
          clearThemeMirror();
          const b = blackout();
          try {
            await b.done;
            await signOut({ callbackUrl: "/auth/signin" });
          } catch {
            b.cancel();
          }
        }}
      >
        Salir y entrar con otra cuenta
      </Button>
    </StatusScreen>
  );
}
