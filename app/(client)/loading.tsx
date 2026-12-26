import Skeleton, { SkeletonGroup, NavbarSkeleton } from "../components/ui/Skeleton";

// Mirrors Inicio as it is (`page.tsx`), so nothing moves when it arrives: the greeting at the foot of
// the team photo's band (`min-h` and all; without a photo the page is shorter, but this file cannot
// know), then «Próximo servicio» as its card (leaf, day, clock, chips, songs with their covers) and
// «Después» as folded cards.
export default function HomeLoading() {
  return (
    <SkeletonGroup label="Cargando servicios de la semana">
      <NavbarSkeleton />
      <div className="flex min-h-[24rem] flex-col justify-end md:min-h-[32rem]">
        <div className="mx-auto w-full max-w-7xl px-6 pb-2">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="mt-3 h-12 w-64 max-w-full md:h-20 md:w-[28rem]" rounded="lg" />
        </div>
      </div>
      <div className="mx-auto mb-16 max-w-7xl px-6 pt-6">
        <Skeleton className="mb-4 h-3.5 w-36" />
        <div className="brand-surface overflow-hidden rounded-[var(--brand-radius-panel)]">
          <div className="flex gap-3.5 py-4 pl-5 pr-4 md:gap-5 md:py-5 md:pl-6 md:pr-5">
            <Skeleton className="h-[78px] w-[58px] shrink-0 md:h-[100px] md:w-[72px]" rounded="lg" />
            <div className="min-w-0 flex-1 space-y-2.5">
              <Skeleton className="h-6 w-40 md:h-8" />
              <Skeleton className="h-4 w-16" />
              <Skeleton className="h-6 w-44" rounded="full" />
            </div>
          </div>
          <div className="border-t border-ink/[0.08] py-5 pl-5 pr-4 md:py-6 md:pl-6 md:pr-5">
            <Skeleton className="mb-3 h-3.5 w-20" />
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="flex items-center gap-3.5 py-2">
                <Skeleton className="h-12 w-12 shrink-0" rounded="lg" />
                <div className="min-w-0 flex-1 space-y-2">
                  <Skeleton className="h-4" style={{ width: `${45 + ((i * 13) % 35)}%` }} />
                  <Skeleton className="h-3 w-24" />
                </div>
                <Skeleton className="h-5 w-8 shrink-0" />
              </div>
            ))}
          </div>
        </div>
        <Skeleton className="mb-4 mt-10 h-3.5 w-24" />
        <CardSkeleton />
      </div>
    </SkeletonGroup>
  );
}

/** A folded service: its leaf, its day, its clock and chips. */
function CardSkeleton() {
  return (
    <div className="brand-surface flex gap-3.5 rounded-[var(--brand-radius-panel)] py-4 pl-5 pr-4">
      <Skeleton className="h-16 w-14 shrink-0" rounded="lg" />
      <div className="min-w-0 flex-1 space-y-2.5">
        <Skeleton className="h-6 w-32" />
        <Skeleton className="h-4 w-14" />
        <Skeleton className="h-5 w-40 max-w-full" rounded="full" />
      </div>
    </div>
  );
}
