import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireActiveSession } from "@/app/utils/authGuards";
import { serverClient } from "@/sanity/lib/serverClient";
import Navbar from "@/app/components/Navbar";
import Button from "@/app/components/ui/Button";
import { ArrowLeftIcon } from "@/app/components/ui/icons";
import SettingsCard from "@/app/components/SettingsCard";
import { revealProps } from "@/app/utils/reveal";
import { PAGE_TITLE } from "@/app/utils/homeHero";
import { MEMBER_PROFILE_QUERY } from "../queries";
import { resolveMemberPhotos } from "@/app/utils/memberPhotoUrl";
import { loadCalendarFeedState } from "@/app/utils/calendarFeedState";
import ConnectedAppsPanel from "@/app/components/ConnectedAppsPanel";
import { loadConnectedApps } from "@/app/appAuth/connectedApps";
import { getMemberAccess } from "@/app/utils/memberAccess";
import { isMinistryMember } from "@/app/utils/ministryAccess";

// Ajustes, alone (R3 F3). Tema, Tamaño de texto and Perfil used to sit at the
// bottom of `/me`, below the services, the availability calendar and the Kids
// block — so «Editar perfil» in the header was a hash link across most of a
// phone-page. They are a destination now, reached from the avatar menu, and
// `/me` answers "who am I and when do I serve".
//
// MINISTRY-NEUTRAL: a theme, a text size and an email address belong to the
// person, not to a ministry, so a kids-only volunteer reaches this page and gets
// the whole card. No `requireWorshipPage`, and nothing here reads a Tipo or an
// assignment. The one ministry read is the «Calendario» block's
// (`loadCalendarFeedState`): the feed is worship-only for now, so a kids-only
// volunteer sees one line saying so instead of links.

export const metadata: Metadata = {
  title: "Ajustes — Backstage",
  description: "Tu tema, el tamaño del texto y tu perfil.",
};

export const revalidate = 60;

export default async function AjustesPage() {
  const session = await requireActiveSession();
  if (!session) redirect("/auth/signin?callbackUrl=/me/ajustes");

  const { sanityId } = session.user;

  // Typed so a projection edit that drops a field `MemberProfile` requires fails
  // the compiler rather than the panel: `email`, `role` and `hasPassword` are
  // non-optional there because every `teamMembers` document carries them.
  const member = await serverClient.fetch<{
    _id: string;
    member_name: string;
    email: string;
    role: string;
    alias?: string;
    notifPrefs?: Record<string, unknown>;
    photoUrl?: string;
    hasPassword: boolean;
  } | null>(MEMBER_PROFILE_QUERY, { id: sanityId }).then((r) => resolveMemberPhotos(r)); // photo marker -> URL (ADR-0095)

  // The «Calendario» block: URLs signed on the server with the member's current generation
  // (ADR-0057). Per-member and secret, which is safe on this page only because it is rendered per
  // request — `requireActiveSession` reads the session cookie, so `revalidate` never shares it.
  const calendarFeed = await loadCalendarFeedState(session.user);

  // «Apps conectadas» (ADR-0091): the person's live native-app sessions on this deployment.
  // Empty while impersonating (the panel then says why), and empty (so not rendered) for everyone
  // until the apps ship.
  const connectedApps = await loadConnectedApps(session.user);

  // MA1 D8: worship members (the only people whose activity is recorded, D3) read what their
  // admins can see. A failed access read shows nothing rather than a line that may not apply.
  let activityRecorded = false;
  try {
    activityRecorded = isMinistryMember(await getMemberAccess(sanityId), "worship");
  } catch {
    activityRecorded = false;
  }

  return (
    <div>
      <Navbar title={member?.alias?.trim() || "Ajustes"} />
      <div className="mx-auto max-w-4xl px-6 pt-10 pb-16">
        <div {...revealProps(0)}>
          {/* Back to the page this hangs off, not to wherever history points. */}
          <Button variant="ghost" size="sm" href="/me">
            <ArrowLeftIcon size={13} />
            Mi semana
          </Button>
          {/* The page title in the display face and a lede naming the six
              sections (the «millones» pass, 2026-10-26). */}
          <h1 className={`${PAGE_TITLE} mt-3`}>
            Ajustes
          </h1>
          <p className="mt-3 font-body text-[17px] leading-snug text-ink-dim md:text-xl">
            Tema, tamaño del texto, calendario y perfil.
          </p>
        </div>

        {/* A null read is not an empty state — every signed-in member has a
            document, so null means this one was not found. Tema and Tamaño de
            texto still render: the second is device-local, and the first PATCHes
            /api/me/theme and reports its own write failure. Only Perfil goes,
            because it has nothing to edit. */}
        {member ? (
          <SettingsCard member={member} calendarFeed={calendarFeed} className="mt-11" {...revealProps(1)} />
        ) : (
          <>
            {/* No live-region role: this is server-rendered and present at first
                paint, so nothing is being INSERTED for a live region to
                announce. The heading carries the message. */}
            <section
              className="mt-8 rounded-xl border border-negative-strong/30 bg-negative-surface-deepest/35 px-5 py-8 text-center"
              {...revealProps(1)}
            >
              <h2 className="font-display text-lg uppercase text-negative-fg">No pudimos cargar tu perfil</h2>
              <p className="font-body text-sm text-mono-500 mt-1">
                Tus datos de perfil no están disponibles ahora mismo.
                Recarga la página; si sigue igual, avísale a un administrador.
              </p>
            </section>
            <SettingsCard member={null} calendarFeed={calendarFeed} className="mt-11" {...revealProps(2)} />
          </>
        )}
        {activityRecorded && (
          <p className="mt-8 font-body text-sm leading-snug text-ink-muted">
            Los admins pueden ver cuándo entras, qué servicios abres, cuándo cambias tu disponibilidad y qué avisos lees y cuándo.
          </p>
        )}
        <ConnectedAppsPanel initial={connectedApps} impersonating={Boolean(session.user.isImpersonating)} />
      </div>
    </div>
  );
}
