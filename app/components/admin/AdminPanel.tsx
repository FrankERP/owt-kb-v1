"use client";

import { useState, useEffect, useCallback, useReducer, useRef, useMemo } from "react";
import dynamic from "next/dynamic";
import { useSession } from "next-auth/react";
import ServicesPanel from "./ServicesPanel";
import type { SolverEngine } from "./solverEngine";
import IntegrityQueuePanel from "./IntegrityQueuePanel";
import PanelSkeleton from "./PanelSkeleton";
import PanelBoundary from "./PanelBoundary";
import AdminRail, { ADMIN_TAB_ICON } from "./AdminRail";
import AssistantPageContext from "../assistant/AssistantPageContext";
import { useIntegrityQueue } from "./useIntegrityQueue";
import { ServiceHandoffProvider, type ServiceHandoffApi } from "./serviceHandoffContext";
import {
  proposalLinkTarget,
  reduceReviewTarget,
  type AdminReviewTarget,
  type AdminTabId,
  type IntegrityIssueTarget,
  type ProposalReviewTarget,
} from "./proposalHandoff";
import { visibleAdminTabs } from "./adminTabs";
import { confirmLeaveIfUnsaved } from "@/app/utils/useUnsavedGuard";
import { ROLLOUT, navRolloutAllows } from "@/app/utils/rollout";

// Five secondary tabs load on demand (Task 6): Servicios + IntegrityQueuePanel
// stay static above, since Servicios is the default tab for most roles and the
// integrity fetch feeds the rail's dot on EVERY tab. `ssr: false` because these
// are all behind an auth-gated client panel that never renders on the server
// anyway (the page above resolves the initial tab, but the body itself only
// ever mounts client-side); `loading: PanelSkeleton` covers the chunk fetch.
//
// A FAILED fetch is `PanelBoundary`'s job, not `PanelSkeleton`'s: App Router
// `next/dynamic` renders `loading` only as a Suspense fallback and never hands
// it an `error`/`retry` pair, so a rejected chunk throws through `React.lazy`
// and would otherwise take the whole page to `app/(client)/error.tsx`. These
// stay at MODULE scope — building them per render is what
// `react-hooks/static-components` forbids, and the caching that makes a retry
// need a page reload lives inside `React.lazy` either way.
const ActivityPanel = dynamic(() => import("./ActivityPanel"), { ssr: false, loading: PanelSkeleton });
const ContentPanel = dynamic(() => import("./ContentPanel"), { ssr: false, loading: PanelSkeleton });
const AvailabilityPanel = dynamic(() => import("./AvailabilityPanel"), { ssr: false, loading: PanelSkeleton });
const ProposalsPanel = dynamic(() => import("./ProposalsPanel"), { ssr: false, loading: PanelSkeleton });

type OWTRole = "super-admin" | "admin" | "content-editor" | "member";

// ─── Tab nav ──────────────────────────────────────────────────────────────────
// The tab union lives beside the transient handoff target (`proposalHandoff`), so
// one reducer owns both and a manual tab change cannot leave a stale target.
// The bar itself is `AdminRail` now: a vertical rail at `lg`, the underline strip
// below it (R5 ruling 3).
type Tab = AdminTabId;

// ─── Main panel ───────────────────────────────────────────────────────────────
export default function AdminPanel({
  role = "super-admin",
  initialTab,
  tabNamedInUrl = false,
  openProposalId,
  engine = "v2",
}: {
  role?: OWTRole;
  /**
   * The effective solver engine, resolved by `/admin`'s Server Component (C6 ENG-3). The literal
   * default is for tests only; the page always passes it, and `engineProp.test.ts` fails a mount
   * that does not.
   */
  engine?: SolverEngine;
  /** Resolved from `?tab=` on the server; see `adminTabs.resolveAdminTab`. */
  initialTab?: Tab;
  /** True only when the URL actually named that tab, rather than falling back. */
  tabNamedInUrl?: boolean;
  /** `?proposal=` of a link that opens «Propuestas» on one proposal (Inicio's «Ver propuesta»). */
  openProposalId?: string;
}) {
  const { data: session } = useSession();
  const viewerId = session?.user?.sanityId ?? null;
  const firstTab = visibleAdminTabs(role)[0]?.id ?? "content";
  // `{ tab, target }` in ONE reducer: a manual tab change always clears the
  // transient handoff target, and a successful focus consumes it, so a remount
  // can never resurrect an obsolete filter/highlight.
  // A link that names a proposal arrives with the handoff already set, the same target a
  // service card builds, so the panel focuses it through the one exact-id resolution.
  const [review, dispatchReview] = useReducer(reduceReviewTarget, {
    tab: initialTab ?? firstTab,
    target: initialTab === "proposals" && openProposalId ? proposalLinkTarget(openProposalId) : null,
  });
  const tab = review.tab;
  const setTab = useCallback(
    (next: Tab) => dispatchReview({ type: "select_tab", tab: next }),
    [],
  );
  // The rail stays on screen while the month grid is open, and `key={tab}` below unmounts the
  // outgoing panel, so a tap on another tab used to throw away a month of hand-assignments
  // with no prompt (Fable review 2026-12-23, finding 5). Only the person's own tap is gated:
  // a handoff that moves the panel on purpose is not leaving.
  const selectTabFromRail = useCallback(
    (next: Tab) => {
      if (next !== tab && !confirmLeaveIfUnsaved()) return;
      setTab(next);
    },
    [setTab, tab],
  );

  // A soft navigation re-renders this panel in place with a new `initialTab`
  // rather than remounting it, and `useReducer`'s initial value is read once.
  //
  // Gated on `tabNamedInUrl`, which is the difference between "the URL asked
  // for a tab" and "the server fell back to one". Without that gate the same
  // gesture had two outcomes: tapping "Admin" in the nav sent the admin back to
  // the first tab or left them where they were, depending only on how they had
  // arrived at /admin minutes earlier — invisible to them, and it also cleared
  // any pending handoff target. Now a link that NAMES a tab moves the panel,
  // and a link to plain /admin is the no-op it looks like; the effect below
  // keeps the address bar honest either way.
  //
  // Adjusted during render, the documented React pattern for a changed prop, so
  // it costs no extra commit.
  //
  // Seeded from `initialTab` only when the URL NAMED it. Seeding from a
  // fallback would record a tab no URL ever asked for: open bare /admin, click
  // Actividad, then follow a colleague's link to that first tab — the value
  // matches the fallback recorded on arrival, so the link would visibly do
  // nothing. Remaining edge, accepted: following the same named tab twice after
  // moving away by hand cannot be told apart by value, and telling it apart
  // needs a per-navigation nonce that is not worth its weight here.
  const [lastResolvedTab, setLastResolvedTab] = useState(tabNamedInUrl ? initialTab : undefined);
  if (tabNamedInUrl && initialTab !== undefined && initialTab !== lastResolvedTab) {
    setLastResolvedTab(initialTab);
    dispatchReview({ type: "select_tab", tab: initialTab });
  }

  /**
   * Keep `?tab=` in step with the visible tab, so a reload or a Back into
   * /admin lands where the admin was instead of on the first tab. Before this
   * the tab lived only in the reducer, and an admin deep in Servicios who
   * refreshed was dropped to the first tab mid-task.
   *
   * `history.replaceState`, deliberately, not the router:
   *   - `router.push` would make Back walk the tabs one by one, so leaving
   *     /admin would take as many presses as tabs visited.
   *   - `router.replace` re-renders the route segment; this panel fetches the
   *     member list and holds filters, and re-running that on every tab press
   *     is a real cost for a purely local change.
   * Rewriting the current entry keeps the URL honest for reload and Back
   * without any navigation at all. The panel itself creates no history entries;
   * the router still creates one per nav-menu tap, all carrying this same URL,
   * so a Back press out of /admin may need repeating after several taps.
   *
   * PASSING THE EXISTING `history.state` IS DELIBERATE, and it has a cost worth
   * knowing before anyone "fixes" it. Next patches `replaceState` and returns
   * early when the state carries `__NA`, which every app-router entry does — so
   * `applyUrlFromHistoryPushReplace` is skipped and the router's `canonicalUrl`
   * keeps saying `/admin`. Consequence: `useSearchParams()` under /admin will
   * NOT see this param. Read the tab from the `initialTab` prop, which the
   * server resolved, and never from that hook.
   *
   * Passing `null` would let Next sync — it would NOT lose the router's own
   * state, since `copyNextJsInternalHistoryState` copies `__NA` and the
   * internals tree back off the current entry — but it dispatches
   * ACTION_RESTORE, which in Next 16 runs `startPPRNavigation` and
   * `spawnDynamicRequests`, falling back to a full page load when the former
   * returns null. That is a server round-trip on this dynamic, auth-gated route
   * for EVERY tab press: the exact cost this approach exists to avoid, paid
   * every time instead of never. Read out of
   * `next/dist/client/components/app-router.js` and `restore-reducer.js` in the
   * vendored copy, not the changelog.
   *
   * NO DEPENDENCY ARRAY, deliberately. Because `canonicalUrl` stays stale, any
   * router commit while the admin stays on this page makes `HistoryUpdater`
   * rewrite the address bar back to plain `/admin`. Keyed on `[tab]` this
   * effect would not re-run and the param would be lost until the next tab
   * press — including on the plain path where the admin picks a tab by click
   * and then taps "Admin" in the nav. Re-asserting on every render costs one
   * URL parse and returns immediately when the param already matches, and it
   * cannot loop: the write reaches no React state, precisely because of the
   * `__NA` skip above.
   */
  useEffect(() => {
    const url = new URL(window.location.href);
    // `proposal` is a one-time pointer: the panel has it as its target by now, and a reload
    // must land on the tab, not jump to that proposal again.
    if (url.searchParams.get("tab") === tab && !url.searchParams.has("proposal")) return;
    url.searchParams.set("tab", tab);
    url.searchParams.delete("proposal");
    window.history.replaceState(window.history.state, "", url);
  });
  const onReviewResolved = useCallback(
    (outcome: string) => dispatchReview({ type: "resolved", outcome }),
    [],
  );
  const handoff = useMemo<ServiceHandoffApi>(
    () => ({
      openProposalReview: (target: ProposalReviewTarget) =>
        dispatchReview({ type: "open_target", target }),
      openIntegrityIssue: (target: IntegrityIssueTarget) =>
        dispatchReview({ type: "open_target", target }),
      openReviewTarget: (target: AdminReviewTarget | null) => {
        if (target) dispatchReview({ type: "open_target", target });
      },
      openServices: () => dispatchReview({ type: "select_tab", tab: "services" }),
      openProposals: () => dispatchReview({ type: "select_tab", tab: "proposals" }),
      clearReviewTarget: () => dispatchReview({ type: "clear" }),
    }),
    [],
  );
  const proposalTarget = review.target?.kind === "proposal_review" ? review.target : null;
  const integrityTarget = review.target?.kind === "integrity_issue" ? review.target : null;
  const railTabs = useMemo(
    () => visibleAdminTabs(role).map((t) => ({ ...t, icon: ADMIN_TAB_ICON[t.id] })),
    [role],
  );
  // ONE integrity load for the page (R5 ruling 4), at the top level rather than
  // inside the Servicios branch: the rail's dot has to be live on every tab, and
  // two callers fetching their own copy could disagree about whether the
  // inventory is clean.
  //
  // Gated on the TAB, not on a role list: the three routes are Servicios' own,
  // so a `content-editor`, who has no Servicios tab, would otherwise take three
  // 403s on every /admin load for a dot that is never rendered for them. One
  // predicate decides both, and it is the same one that builds the rail.
  const showsServices = useMemo(() => railTabs.some((t) => t.id === "services"), [railTabs]);
  const integrity = useIntegrityQueue({ enabled: showsServices, onResolved: onReviewResolved });
  // Entering Servicios re-reads the inventory. The queue is loaded once per
  // mount otherwise (`docs/SERVICE_READINESS_UI.md`), and a manager who fixes a
  // document in Studio and comes back to the tab should not have to find
  // «Recargar» to see it. Deliberately NOT on first mount — `reload` already ran
  // there, and a second pass would be three duplicate requests on every load.
  const reloadIntegrity = integrity.reload;
  const prevTabRef = useRef(tab);
  useEffect(() => {
    const previous = prevTabRef.current;
    prevTabRef.current = tab;
    if (tab === "services" && previous !== "services") reloadIntegrity();
  }, [tab, reloadIntegrity]);
  // ── One tree, not six ────────────────────────────────────────────────────
  // Every tab used to `return` early with its OWN <TabBar> and its own
  // `brand-surface` panel box. One tab bar renders now, the body is keyed by
  // tab, and the boxes are gone (ADR-0035) — the cards inside a panel are the
  // only frames left on this page.

  const body = (() => {
    switch (tab) {
      case "services":
        return (
          <ServiceHandoffProvider value={handoff}>
            <div className="min-w-0 space-y-4">
              {/*
                Read-only global integrity queue: issues no validated card owns. Handed to the
                board as a slot under its heading (bloque 4): one line when clean, the panel when
                not, and nothing over «Editar mes» or «Generar mes» — the editor reads the same
                inventory for its own edit admission and refuses in its own words.
              */}
              <ServicesPanel
                engine={engine}
                viewerId={viewerId}
                integritySlot={
                  <IntegrityQueuePanel
                    queue={integrity.queue}
                    tone={integrity.tone}
                    loading={integrity.loading}
                    firstLoad={integrity.firstLoad}
                    sources={integrity.sources}
                    reload={integrity.reload}
                    target={integrityTarget}
                    onResolved={integrity.resolve}
                  />
                }
              />
            </div>
          </ServiceHandoffProvider>
        );
      case "proposals":
        return (
          <ServiceHandoffProvider value={handoff}>
            <PanelBoundary>
              <ProposalsPanel target={proposalTarget} onResolved={onReviewResolved} viewerId={viewerId} />
            </PanelBoundary>
          </ServiceHandoffProvider>
        );
      case "availability":
        return (
          <PanelBoundary>
            <AvailabilityPanel />
          </PanelBoundary>
        );
      case "activity":
        return (
          <PanelBoundary>
            {/* Only admins reach Actividad, so at the `admins` stage everyone here sees the way in. */}
            <ActivityPanel
              showYear={ROLLOUT.yearInReviewTeam.stage === "admins" || navRolloutAllows("yearInReviewTeam", role === "super-admin")}
            />
          </PanelBoundary>
        );
      default:
        // «Contenido». Miembros moved to /super-admin (ADR-0075, 2026-10-29).
        return (
          <PanelBoundary>
            <ContentPanel canDelete={role === "super-admin" || role === "admin"} />
          </PanelBoundary>
        );
    }
  })();

  return (
    // `--admin-rail-w` (200px by default) is the rail's column: `app/brand.css`
    // drops it to 56px while the planner is open, so the widened frame's
    // arithmetic has ONE number for the rail rather than two that can drift.
    // `space-y-6` is the phone's gap between the strip and the body — below `lg`
    // this is a plain block and the grid's `gap` does not apply.
    <div className="mt-6 space-y-6 lg:grid lg:grid-cols-[var(--admin-rail-w,200px)_1fr] lg:gap-8 lg:space-y-0">
      {/* Tells the assistant bubble which admin tab is open (ADR-0060). */}
      <AssistantPageContext label={`Panel de admin · ${railTabs.find((t) => t.id === tab)?.label ?? "Admin"}`} />
      <AdminRail
        tabs={railTabs}
        active={tab}
        onChange={selectTabFromRail}
        integrityTone={integrity.tone}
        // The hook's HELD count, not `queue.count`: the live one is 0 while a
        // reload is in flight, so the dot would read «0 problemas» in red.
        integrityCount={integrity.count}
      />
      {/* `key={tab}`: the incoming panel MOUNTS and fades in rather than the
          outgoing one being held alive beside it. These panels are thousands of
          lines each and only the active one is ever mounted. */}
      <div key={tab} className="brand-admin-workspace min-w-0 animate-fade-in">
        {body}
      </div>
    </div>
  );
}

