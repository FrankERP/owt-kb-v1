import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { operationalClient } from "@/sanity/lib/operationalClient";
import Navbar from "@/app/components/Navbar";
import Button from "@/app/components/ui/Button";
import { ArrowLeftIcon } from "@/app/components/ui/icons";
import MemberYearCards from "@/app/components/yearInReview/MemberYearCards";
import { requireWorshipPage } from "@/app/utils/worshipPageGate";
import { getMemberAccess } from "@/app/utils/memberAccess";
import { rolloutAllows } from "@/app/utils/rollout";
import { revealProps } from "@/app/utils/reveal";
import { PAGE_TITLE } from "@/app/utils/homeHero";
import { memberYear, type MemberYear } from "@/app/utils/yearInReview";
import { cdmxToday, readYearInput } from "@/app/utils/yearInReviewRead";
import { MEMBER_PHOTO_VALUE, memberFields } from "@/app/utils/memberPrivateGroq";
import { resolveMemberPhotos } from "@/app/utils/memberPhotoUrl";

// «Tu año en Alabanza»: the member's own year-end summary (spec
// `docs/superpowers/specs/2026-12-14-year-in-review-design.md`). Worship members only, and only once
// the `yearInReviewMember` rollout reaches them — until Frank opens it, the super-admin alone; anyone
// else gets a 404, so the page does not exist for them yet. Only the signed-in person's own year is
// computed here; the page takes no person in its address.

export const metadata: Metadata = {
  title: "Tu año — Backstage",
  description: "Tu año en Alabanza: servicios, canciones, con quién serviste y tu mes más intenso.",
};

export default async function MemberYearPage() {
  const session = await requireWorshipPage("/me/resumen");
  const { sanityId } = session.user;
  const access = await getMemberAccess(sanityId);
  if (!rolloutAllows("yearInReviewMember", access)) notFound();

  const { today, year } = cdmxToday();
  let data: MemberYear | null = null;
  try {
    const [input, me] = await Promise.all([
      readYearInput(year, today),
      operationalClient.fetch<{ _id: string; member_name?: string; alias?: string; photoUrl?: string | null } | null>(
        // Through priv() (ADR-0095).
        `*[_type == "teamMembers" && _id == $id][0]{ _id, ${memberFields(["member_name", "alias"])}, "photoUrl": ${MEMBER_PHOTO_VALUE} }`,
        { id: sanityId },
      ).then((r) => resolveMemberPhotos(r)),
    ]);
    if (me) {
      data = memberYear(input, {
        id: me._id,
        name: me.alias?.trim() || me.member_name?.trim() || "",
        photoUrl: me.photoUrl ?? null,
      });
    }
  } catch (err) {
    console.error("[me/resumen] read failed:", err instanceof Error ? err.message : err);
    data = null;
  }

  return (
    <div>
      <Navbar title={`Tu ${year}`} />
      <div className="mx-auto max-w-xl px-6 pt-10 pb-16">
        <div {...revealProps(0)}>
          <Button variant="ghost" size="sm" href="/me">
            <ArrowLeftIcon size={13} />
            Mi semana
          </Button>
          <h1 className={`${PAGE_TITLE} mt-3`}>Tu {year}</h1>
        </div>
        <div className="mt-8" {...revealProps(1)}>
          {data ? (
            <MemberYearCards data={data} year={year} />
          ) : (
            <section className="rounded-xl border border-negative-strong/30 bg-negative-surface-deepest/35 px-5 py-8 text-center">
              <h2 className="font-display text-lg uppercase text-negative-fg">No pudimos cargar tu año</h2>
              <p className="mt-1 font-body text-sm text-ink-muted">Recarga la página en un momento.</p>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
