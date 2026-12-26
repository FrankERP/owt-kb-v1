import Skeleton, { SkeletonGroup, NavbarSkeleton } from "../../components/ui/Skeleton";

// Mirrors the Calendario as it opens (`CalendarView`): the month as the page's title with its two
// round arrows and the count under it, the week strip (range, weekday, number, dots), the Agenda|Mes
// control and the agenda's first cards; from `lg`, the chosen service's card beside them. The seven strip cells keep the `grid-cols-7` the calendar's
// month grid also uses (pinned by loadingSkeletons.test.ts).
export default function ScheduleLoading() {
  return (
    <SkeletonGroup label="Cargando el calendario">
      <NavbarSkeleton />
      <div className="mx-auto max-w-4xl px-6 pb-16 pt-6 lg:max-w-7xl">
        <div className="mb-7 flex flex-col gap-2.5">
          <div className="flex items-end justify-between gap-3">
            <Skeleton className="h-11 w-48 md:h-[72px] md:w-96" rounded="lg" />
            <div className="flex shrink-0 items-center gap-2 pb-1.5">
              <Skeleton className="h-11 w-11" rounded="full" />
              <Skeleton className="h-11 w-11" rounded="full" />
            </div>
          </div>
          <Skeleton className="h-5 w-60 max-w-full" />
        </div>

        <div className="lg:grid lg:grid-cols-[minmax(20rem,25rem)_minmax(0,1fr)] lg:items-start lg:gap-8">
          <div className="min-w-0">
            {/* Week strip */}
            <div className="mb-6">
              <Skeleton className="mx-auto mb-2 h-4 w-28" />
              <div className="grid grid-cols-7">
                {Array.from({ length: 7 }, (_, i) => (
                  <div key={i} className="flex flex-col items-center gap-1.5 py-1">
                    <Skeleton className="h-3.5 w-7" />
                    <Skeleton className="h-10 w-10" rounded="full" />
                    <span className="h-[5px]" />
                  </div>
                ))}
              </div>
            </div>

            {/* Agenda | Mes */}
            <div className="mb-8 flex justify-center">
              <Skeleton className="h-9 w-40" rounded="lg" />
            </div>

            {/* A month's title and its cards */}
            <Skeleton className="mb-4 h-3.5 w-40" />
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="brand-surface mb-3 flex gap-3.5 rounded-[var(--brand-radius-panel)] py-4 pl-5 pr-4">
                <Skeleton className="h-16 w-[52px] shrink-0" rounded="lg" />
                <div className="min-w-0 flex-1 space-y-2.5">
                  <Skeleton className="h-6 w-32" />
                  <Skeleton className="h-4 w-14" />
                  <Skeleton className="h-5 w-28" rounded="full" />
                </div>
              </div>
            ))}
          </div>
          {/* From `lg`, the service beside the list. */}
          <Skeleton className="hidden h-[32rem] lg:block" rounded="lg" />
        </div>
      </div>
    </SkeletonGroup>
  );
}
