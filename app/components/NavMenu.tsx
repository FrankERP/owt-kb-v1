"use client";

import { useState, useEffect } from "react";
import { signOut, useSession } from "next-auth/react";
import { clearThemeMirror } from "@/app/utils/themePref";
import { blackout } from "@/app/components/ui/Blackout";
import Link from "next/link";
import Image from "next/image";
import Menu, { MenuHeader, MenuItem, MenuSeparator } from "@/app/components/ui/Menu";
import Presence from "@/app/components/ui/Presence";
import Skeleton from "@/app/components/ui/Skeleton";
import { useMediaQuery } from "@/app/components/ui/useMediaQuery";
import { COMPUTER, SHORTCUTS_EVENT } from "@/app/utils/shortcuts";
import { availableSections, navAccess } from "./navSections";

// Cache the badge count briefly so it isn't refetched on every navigation.
const NOTIF_KEY = "owt_notif_count";
const NOTIF_TTL = 60 * 1000;

/** `rose`: there are more than the last count this tab saw, so the badge has news to tell. */
function useNotifCount(authed: boolean): { count: number; rose: boolean } {
  const [seen, setSeen] = useState({ count: 0, rose: false });
  useEffect(() => {
    if (!authed) { setSeen({ count: 0, rose: false }); return; }
    let cancelled = false;
    let before = 0;
    try {
      const raw = sessionStorage.getItem(NOTIF_KEY);
      if (raw) {
        const { c, t } = JSON.parse(raw);
        if (Date.now() - t < NOTIF_TTL) { setSeen({ count: c, rose: false }); return; }
        before = c;
      }
    } catch { /* ignore */ }
    fetch("/api/notifications/count")
      .then(r => (r.ok ? r.json() : null))
      .then((answer: { count?: number } | null) => {
        // A failed read is not «cero»: the next good one would then look like news.
        if (cancelled || !answer) return;
        const c = answer.count;
        setSeen({ count: c ?? 0, rose: (c ?? 0) > before });
        try { sessionStorage.setItem(NOTIF_KEY, JSON.stringify({ c: c ?? 0, t: Date.now() })); } catch { /* ignore */ }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [authed]);
  return seen;
}

export default function NavMenu() {
  const { data: session, status } = useSession();
  const user = session?.user ?? null;
  const computer = useMediaQuery(COMPUTER);
  const { count: notifCount, rose } = useNotifCount(!!user);
  // The avatar can fail to load (a session made before the photo moved, a photo removed since):
  // remember which src failed and show initials for it, so a broken image never sits in the navbar.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  // While the session resolves on the client, reserve the avatar's space to
  // avoid layout shift and a flash of the sign-in link for logged-in users.
  if (status === "loading") {
    return <Skeleton className="h-9 w-9" rounded="full" />;
  }

  if (!user) {
    return (
      <Link
        href="/auth/signin"
        className="font-body text-[15px] font-normal text-mono-500 hover:text-accent transition-colors"
      >
        Iniciar sesión
      </Link>
    );
  }

  const initials = user.name?.slice(0, 2).toUpperCase() ?? "??";
  const avatar = user.image && user.image !== failedSrc ? user.image : null;
  const onAvatarError = () => setFailedSrc(user.image ?? null);
  const firstName = user.name?.split(" ")[0];
  const badge = (
    <span aria-hidden className="w-3.5 h-3.5 rounded-full bg-negative-strong border-2 border-surface-base flex items-center justify-center">
      <span className="font-label text-[10px] text-white leading-none">{notifCount > 9 ? "9+" : notifCount}</span>
    </span>
  );

  return (
    <Menu
      label="Menú de cuenta"
      align="end"
      trigger={
        <button
          type="button"
          className="relative flex items-center gap-2 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2 focus-visible:ring-offset-surface-base group"
          aria-label={
            notifCount > 0
              ? `Menú de usuario, ${notifCount} ${notifCount === 1 ? "notificación" : "notificaciones"}`
              : "Menú de usuario"
          }
        >
          {avatar ? (
            <Image
              src={avatar}
              onError={onAvatarError}
              alt={user.name ?? ""}
              width={36}
              height={36}
              // unoptimized: serve the original JPEG/PNG, not Next's WebP — the iOS
              // WKWebView (Capacitor wrap) fails to decode the optimized WebP avatar.
              unoptimized
              className="rounded-full ring-2 ring-transparent group-hover:ring-accent/40 transition-[box-shadow,transform] duration-fast ease-out-brand"
            />
          ) : (
            <div className="w-9 h-9 rounded-full bg-surface-accent-solid text-on-fill flex items-center justify-center ring-2 ring-transparent group-hover:ring-accent/40 transition-[box-shadow,transform] duration-fast ease-out-brand">
              <span className="font-label text-xs text-on-fill">{initials}</span>
            </div>
          )}
          {/* The bar is mounted again on every page. A count that was already there is simply there:
              it pops only when more came, or every navigation would announce the same three avisos. */}
          {rose ? (
            <Presence show={notifCount > 0} appear variant="pop" className="absolute -top-0.5 -right-0.5">{badge}</Presence>
          ) : (
            notifCount > 0 && <span className="absolute -top-0.5 -right-0.5">{badge}</span>
          )}
        </button>
      }
    >
      {/* A real menu now: Menu supplies arrow-key navigation, so role=menu is honest. */}
      <MenuHeader>
        {avatar ? (
          <div className="flex items-center gap-2.5 mb-0">
            <Image src={avatar} onError={onAvatarError} alt={user.name ?? ""} width={28} height={28} unoptimized className="rounded-full shrink-0" />
            <span className="font-body text-[15px] font-normal text-mono-400 min-w-0 truncate">{firstName}</span>
          </div>
        ) : (
          <span className="font-body text-[15px] font-normal text-mono-400">{firstName}</span>
        )}
      </MenuHeader>
      {/* F3 split /me into Mi semana / Disponibilidad / Ajustes and the tab bars
          lost «Yo» in M1 F2, so this menu is /me's one entry point — it lists all
          three halves. Tema lives inside Ajustes. */}
      <MenuItem href="/me">Mi semana</MenuItem>
      <MenuItem href="/me/disponibilidad">Disponibilidad</MenuItem>
      <MenuItem href="/me/ajustes">Ajustes</MenuItem>
      {/* Its keys are all Alabanza's (`shortcutList`). */}
      {computer && availableSections(navAccess(user)).includes("worship") && <MenuItem onSelect={() => window.dispatchEvent(new Event(SHORTCUTS_EVENT))}>Atajos de teclado</MenuItem>}
      {/* People across every ministry: no ministry's nav holds it (ADR-0075).
          The session role, so it is gone while impersonating. */}
      {user.role === "super-admin" && (
        <>
          <MenuSeparator />
          <MenuItem href="/super-admin">Super admin</MenuItem>
        </>
      )}
      <MenuSeparator />
      <MenuItem
        onSelect={async () => {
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
        Cerrar sesión
      </MenuItem>
    </Menu>
  );
}
