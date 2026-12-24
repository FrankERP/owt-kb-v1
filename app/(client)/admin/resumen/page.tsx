import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import Navbar from "@/app/components/Navbar";
import Button from "@/app/components/ui/Button";
import { ArrowLeftIcon } from "@/app/components/ui/icons";
import TeamYearView from "@/app/components/yearInReview/TeamYearView";
import { requireActiveManager } from "@/app/utils/authGuards";
import { getMemberAccess } from "@/app/utils/memberAccess";
import { rolloutAllows } from "@/app/utils/rollout";
import { PAGE_LEDE, PAGE_TITLE, SHEET_TITLE } from "@/app/utils/homeHero";
import { memberYears, teamYear, type MemberYear, type TeamYear } from "@/app/utils/yearInReview";
import { cdmxToday, readYearInput } from "@/app/utils/yearInReviewRead";
import { readMemberActivity } from "@/app/utils/memberActivityRead";
import { teamAppFacts, type TeamAppFacts } from "@/app/utils/yearInReviewApp";

// «El equipo en el año»: Alabanza's year-end summary for its admins (spec
// `docs/superpowers/specs/2026-12-14-year-in-review-design.md`). Admins and the super-admin, never a
// content-editor (the «Actividad» audience, since the page folds its numbers in), and only once the
// `yearInReviewTeam` rollout reaches them (open to Alabanza's admins since 2026-12-15). Anyone else
// gets a 404. For the super-admin alone it also carries every member's own year, for the preview: each
// member's summary is still his to see first («dejemos lo de por miembro por ahora», 2026-12-15), so an
// admin's page gets no member years at all, not merely a hidden section.

export const metadata: Metadata = { title: "Resumen del año — Backstage" };

export default async function TeamYearPage() {
  const session = await requireActiveManager();
  if (!session) redirect("/");
  if (session.user.role === "content-editor") notFound();
  const access = await getMemberAccess(session.user.sanityId);
  if (!rolloutAllows("yearInReviewTeam", access)) notFound();

  const { today, year } = cdmxToday();
  let team: TeamYear | null = null;
  let members: MemberYear[] = [];
  let app: TeamAppFacts | null = null;
  const [input, rows] = await Promise.allSettled([
    readYearInput(year, today),
    // Worship scope for everyone, the super-admin included: this is Alabanza's year.
    readMemberActivity({ all: false }),
  ]);
  if (input.status === "fulfilled") {
    team = teamYear(input.value);
    if (rolloutAllows("yearInReviewMember", access)) members = memberYears(input.value);
  } else {
    console.error("[admin/resumen] year read failed:", input.reason instanceof Error ? input.reason.message : input.reason);
  }
  if (rows.status === "fulfilled") app = teamAppFacts(rows.value, today);

  return (
    <div>
      <Navbar title="Resumen del año" />
      <div className="mx-auto max-w-3xl px-6 pt-10 pb-20">
        <Button variant="ghost" size="sm" href="/admin?tab=activity">
          <ArrowLeftIcon size={13} />
          Actividad
        </Button>
        <p className={`${SHEET_TITLE} mt-4`}>Alabanza · Solo admins</p>
        <h1 className={`${PAGE_TITLE} mt-2`}>El equipo en {year}</h1>
        <p className={`${PAGE_LEDE} mt-3`}>Todo lo que hicimos juntos en {year}, con el detalle de cada persona.</p>
        <div className="mt-10">
          {team ? (
            <TeamYearView team={team} members={members} app={app} />
          ) : (
            <section className="rounded-xl border border-negative-strong/30 bg-negative-surface-deepest/35 px-5 py-8 text-center">
              <h2 className="font-display text-lg uppercase text-negative-fg">No pudimos cargar el resumen</h2>
              <p className="mt-1 font-body text-sm text-ink-muted">Recarga la página en un momento.</p>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
