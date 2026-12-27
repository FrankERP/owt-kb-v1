"use client";

import { useState, useEffect, useRef, useCallback, useId, Fragment } from "react";
import { useRouter } from "next/navigation";
import { ProposalStatus } from "@/app/utils/interface";
import { normalizeMedleyTags } from "@/app/utils/medley";
import { ChainLinkIcon } from "@/app/components/ChainLinkIcon";
import { useToast } from "@/app/components/ui/Toast";
import ProposalThread, { type ThreadMessage } from "@/app/components/ProposalThread";
import CueDialog from "@/app/components/ui/CueDialog";
import Button, { DONE_MS } from "@/app/components/ui/Button";
import ApprovedStamp from "@/app/components/ApprovedStamp";
import { useTransientValue } from "@/app/utils/useTransientValue";
import { ArrowLeftIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, ChevronUpIcon, CloseIcon, MusicNoteIcon, PlusIcon, UndoIcon } from "@/app/components/ui/icons";
import { formatKey, formatKeys } from "@/app/utils/formatKey";
import { pageLinkOf } from "@/app/utils/useUnsavedGuard";
import { useReorder } from "@/app/components/ui/useReorder";
import { reviewComment } from "@/app/utils/proposalThread";
import { PROPOSAL_NOTES_MAX } from "@/app/utils/proposalNotesLimit";
import { songKeyHistoryCopy } from "@/app/utils/songKeyHistory";
import SongKeysSheet from "./SongKeysSheet";
import { useKeyHistories } from "./useKeyHistories";

// Design pass (2026-10-22, item 12 of «Diseño para miembros»): the oldest screen
// in the app, and every one of its controls was drawn by hand — «Volver»,
// «Recargar», the dashed «Agregar canción», the key picker, the «X», the save
// bar. They are the house `Button` now, doing exactly what they did. Keys are
// SHOWN through `formatKey` («B♭», never «Bb») and stored untouched. The song
// search, which was a 256 px box floating over the list with its results
// clipped inside, is a `CueDialog` sheet: the results get the screen, and the
// sheet stays open after an add so a lead can pick the whole set in one go —
// the + of the row the lead just added becomes a ✓ in its place.

const uid = () => Math.random().toString(36).slice(2, 9);

interface SongResult {
  _id: string;
  title: string;
  author: string;
  key: string;
  previous_keys: string[];
}

interface ProposalSong {
  songId: string;
  title: string;
  author: string;
  key: string;
  play_key: string;
  previous_keys?: string[];
  medley_tag?: string;
}

// The single shared proposal for the service (one doc all leads co-edit).
interface SharedProposal {
  _id: string;
  _rev: string;
  status: ProposalStatus;
  lead_notes?: string;
  team_notes?: string;
  /** The lead's copy of the pastor's message (ADR-0087). */
  pastor_message?: string;
  admin_notes?: string;
  reviewed_at?: string | null;
  messages?: ThreadMessage[] | null;
  createdById?: string;
  contributors?: Array<{ id: string; name: string }>;
  songs?: Array<{
    song_id: string;
    title: string;
    author: string;
    key: string;
    play_key: string;
    medley_tag?: string;
  }>;
}

interface RoleDoc {
  _id: string;
  _type: string;
  week?: string;
  date?: string;
  service_name?: string;
  service_type: "sunday" | "saturday" | "special";
  service_date: string;
}

interface Props {
  roleDoc: RoleDoc;
  proposal: SharedProposal | null;
  currentUserId: string;
  /**
   * What admins wrote to this service's leads from its card (ADR-0065) —
   * typically what the pastor shared. Read-only here; merged into the thread by `at`.
   */
  earlierMessages?: ThreadMessage[] | null;
  /** The service's «Mensaje del pastor» (ADR-0065, 2026-10-24): pinned, read-only. */
  pastorMessage?: string | null;
}

// ─── Key options ─────────────────────────────────────────────────────────────

// The names the transposer gives each key (`keyRootAt`, ADR-0101), so a key picked here and the chart
// it moves read the same. A proposal saved with another spelling keeps it (`keyOptionsFor`).
const KEY_OPTIONS = [
  "A", "Am", "Bb", "Bbm", "B", "Bm", "C", "Cm",
  "Db", "C#m", "D", "Dm", "Eb", "Ebm", "E", "Em",
  "F", "Fm", "F#", "F#m", "G", "Gm", "Ab", "G#m",
];

/**
 * The picker's options for one row: the list above, plus the song's own
 * spellings when the catalogue stores one the list lacks («C#», «Abm»). Without
 * them the row's key would press no pill, and a lead who changed it by mistake
 * could not get back to the song's own key short of removing and re-adding it.
 */
function keyOptionsFor(song: Pick<ProposalSong, "key" | "play_key">): string[] {
  const own = [song.play_key, song.key].filter(k => k && !KEY_OPTIONS.includes(k));
  return own.length ? [...new Set(own), ...KEY_OPTIONS] : KEY_OPTIONS;
}

// ─── Status badge ─────────────────────────────────────────────────────────────

const STATUS_LABEL: Record<ProposalStatus, string> = {
  draft: "Borrador",
  pending: "En revisión",
  approved: "Aprobada",
  changes_requested: "Cambios solicitados",
};

// Three hues a glance tells apart («Los momentos» E): amber is the one that waits on the lead, the accent the
// one that waits on the admins (violet means setlist). «Aprobada» is `ApprovedStamp`. The same on the three apps.
const STATUS_STYLE: Record<Exclude<ProposalStatus, "approved">, string> = {
  draft: "bg-mono-500/15 text-mono-400 border border-mono-500/30",
  pending: "bg-accent/15 text-accent border border-accent/30",
  changes_requested: "bg-warning-fg/15 text-warning-strong border border-warning-fg/40",
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatServiceDate(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("es-MX", {
    weekday: "long", year: "numeric", month: "long", day: "numeric", timeZone: "UTC",
  });
}

function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** The editor's songs as they come off a stored proposal. */
function songsFromProposal(proposal: SharedProposal | null | undefined): ProposalSong[] {
  if (!proposal?.songs?.length) return [];
  return proposal.songs.map(s => ({
    songId: s.song_id,
    title: s.title,
    author: s.author,
    key: s.key,
    play_key: s.play_key || s.key,
    medley_tag: s.medley_tag,
  }));
}

/**
 * Stable fingerprint of the state a save actually persists, for detecting
 * unsaved work. Order is part of it — a setlist IS its order.
 *
 * `proposalId` is an input rather than a nicety: `leadNotes` is sent ONLY while
 * no proposal document exists (see the payload in `save`), and the field stops
 * being rendered at the same moment. So it has to leave the fingerprint exactly
 * when it leaves the payload — otherwise the first save, which mints the id,
 * would leave the editor reading as permanently dirty the instant it succeeded.
 *
 * Notes are trimmed on both sides, so a stray trailing space is not "work".
 */
export function proposalSnapshot(
  songs: Array<Pick<ProposalSong, "songId" | "play_key" | "medley_tag">>,
  teamNotes: string,
  leadNotes: string,
  proposalId: string | null,
  pastorMessage = "",
): string {
  return JSON.stringify({
    songs: songs.map(s => [s.songId, s.play_key ?? "", s.medley_tag ?? ""]),
    teamNotes: teamNotes.trim(),
    leadNotes: proposalId ? "" : leadNotes.trim(),
    pastorMessage: pastorMessage.trim(),
  });
}

/** Marks, in the browser's history, the extra entry an unsaved change puts on top of this page. */
const SPARE = "owtSpare";

// ─── Component ────────────────────────────────────────────────────────────────

export default function ProposalEditor({ roleDoc, proposal, currentUserId, earlierMessages, pastorMessage }: Props) {
  const router = useRouter();

  const [songs, setSongs] = useState<ProposalSong[]>(() => songsFromProposal(proposal));

  const [messages, setMessages] = useState<ThreadMessage[]>(proposal?.messages ?? []);
  const [leadNotes, setLeadNotes] = useState(proposal?.lead_notes ?? "");
  const [teamNotes, setTeamNotes] = useState(proposal?.team_notes ?? "");
  const [pastorDraft, setPastorDraft] = useState(proposal?.pastor_message ?? "");
  const [status, setStatus]       = useState<ProposalStatus>(proposal?.status ?? "draft");
  // Opened with changes requested, the page opens on what the reviewer wrote. The focus is given once: a
  // proposal that changes under an open editor never moves the reader.
  const review = status === "changes_requested" ? reviewComment(messages, proposal?.reviewed_at) : null;
  const reviewRef = useRef<HTMLElement>(null);
  useEffect(() => { reviewRef.current?.focus(); }, []);
  // Which save is in flight — the bar's two buttons each swap their own label.
  const [savingAs, setSavingAs]   = useState<"draft" | "pending" | null>(null);
  const saving = savingAs !== null;
  // The save the server just confirmed: its button says so for `DONE_MS`.
  const [savedAs, flashSavedAs] = useTransientValue<"draft" | "pending" | null>(null, DONE_MS);
  const { toast } = useToast();
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [staleReload, setStaleReload] = useState(false);

  // Saved-state snapshot `dirty` compares against; re-seeded after each
  // successful save. Same shape as `useAvailability`'s, and for the same
  // reason: this editor holds a whole setlist and had no guard at all, so
  // "Volver" discarded a reordered, retuned, medley-linked list in silence.
  const [initialSnap, setInitialSnap] = useState(() =>
    proposalSnapshot(
      songsFromProposal(proposal),
      proposal?.team_notes ?? "",
      proposal?.lead_notes ?? "",
      proposal?._id ?? null,
      proposal?.pastor_message ?? "",
    ),
  );

  // The submit-confirmation dialog is a `CueDialog` (traps focus, restores it
  // to the opener on close, and closes on Escape/backdrop) — see Step 3 of
  // the M0b-1 overlays task for why the hand-rolled version it replaced
  // needed a trap in the first place.
  const reviewTitleId = useId();
  const teamNotesId = useId();
  const leadNotesId = useId();
  const pastorMessageId = useId();

  // The doc revision for optimistic concurrency. MUST track the live prop (not a
  // one-time initializer): after a 409 the reload banner calls router.refresh(),
  // which re-runs the server component and delivers a fresh _rev — we re-seed
  // from it here so the next save carries the current revision, not a stale one.
  const [rev, setRev] = useState<string | null>(proposal?._rev ?? null);
  useEffect(() => { setRev(proposal?._rev ?? null); }, [proposal?._rev]);

  // The observed proposal id travels with the revision: after a first save the
  // shared proposal exists, so the next save must observe it as a singleton even
  // before router.refresh() re-delivers the prop.
  const [proposalId, setProposalId] = useState<string | null>(proposal?._id ?? null);
  useEffect(() => { if (proposal?._id) setProposalId(proposal._id); }, [proposal?._id]);

  // Other leads who have edited this shared proposal (exclude me).
  const otherContributors = (proposal?.contributors ?? [])
    .filter(c => c.id && c.id !== currentUserId)
    .map(c => c.name)
    .filter(Boolean);

  // Reordering can break a medley apart or interleave two, so the tags are re-derived.
  const moveSong = (from: number, to: number) => {
    setSongs(prev => {
      if (to < 0 || to >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return normalizeMedleyTags(next, uid);
    });
  };

  // The grip drags with a mouse or a finger; the arrows stay for who cannot drag.
  const { list: rowsRef, handle: grip } = useReorder(moveSong);

  // Precondition: idxB === idxA + 1 (the toggle sits between consecutive rows).
  const toggleMedleyLink = (idxA: number, idxB: number) => {
    setSongs(prev => {
      const next = prev.map(e => ({ ...e }));
      const a = next[idxA];
      const b = next[idxB];
      if (a.medley_tag && b.medley_tag && a.medley_tag === b.medley_tag) {
        // Already linked — split at this boundary.
        const tag = a.medley_tag;
        const group = next.reduce<number[]>((acc, e, i) => e.medley_tag === tag ? [...acc, i] : acc, []);
        const splitPos = group.indexOf(idxB);
        const left = group.slice(0, splitPos);
        const right = group.slice(splitPos);
        if (left.length < 2) left.forEach(i => { next[i].medley_tag = undefined; });
        if (right.length >= 2) {
          const t = uid();
          right.forEach(i => { next[i].medley_tag = t; });
        } else {
          right.forEach(i => { next[i].medley_tag = undefined; });
        }
      } else {
        // Link them — merge groups or create a new tag.
        const aTag = a.medley_tag;
        const bTag = b.medley_tag;
        if (aTag && bTag) {
          next.forEach(e => { if (e.medley_tag === bTag) e.medley_tag = aTag; });
        } else if (aTag) {
          b.medley_tag = aTag;
        } else if (bTag) {
          a.medley_tag = bTag;
        } else {
          const t = uid();
          a.medley_tag = t;
          b.medley_tag = t;
        }
      }
      return next;
    });
  };

  // Key picker
  // Whose picker is open. By song, not by place: a drag moves the row and the picker goes with it.
  const [keyPickerFor, setKeyPickerFor] = useState<string | null>(null);
  const keyPickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (keyPickerFor === null) return;
    const handler = (e: MouseEvent) => {
      if (keyPickerRef.current && !keyPickerRef.current.contains(e.target as Node)) {
        setKeyPickerFor(null);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [keyPickerFor]);

  // «Ver tonos»: the keys each song was played in, and with whom. By song too, so a drag keeps it.
  const keyHistories = useKeyHistories(roleDoc._id, songs.map(s => s.songId), status !== "approved");
  // Kept while the sheet closes, so it slides away with its words on.
  const [keysFor, setKeysFor] = useState<string | null>(null);
  const [keysOpen, setKeysOpen] = useState(false);
  const keysIdx = songs.findIndex(s => s.songId === keysFor);

  // Song search
  const [searchQuery, setSearchQuery]   = useState("");
  const [searchResults, setSearchResults] = useState<SongResult[]>([]);
  const [searching, setSearching]       = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [sheetOpen, setSheetOpen]       = useState(false);
  // The one row whose ✓ pops: the rows already in the set are drawn at rest.
  const [lastAdded, setLastAdded]       = useState<string | null>(null);
  const debounceRef  = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The newest request wins: a slower, earlier answer must not replace the
  // list the lead is looking at, nor flip `searching` off while the newer
  // request is still out.
  const searchSeq    = useRef(0);

  const showToast = (msg: string, ok = true) => toast({ message: msg, tone: ok ? "ok" : "error" });

  const search = useCallback((q: string) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      const seq = ++searchSeq.current;
      setSearching(true);
      try {
        const res = await fetch(`/api/me/songs?q=${encodeURIComponent(q)}`);
        // Guard against a non-array body (e.g. a 401/500 { error } object): storing
        // it and calling .map() on render would white-screen the editor and lose
        // the in-progress setlist. A failed read is SAID, not shown as an empty
        // catalogue — «Sin resultados» and «your session expired» must not look alike.
        const data: unknown = res.ok ? await res.json() : null;
        if (seq !== searchSeq.current) return;
        if (Array.isArray(data)) {
          setSearchResults(data as SongResult[]);
          setSearchFailed(false);
        } else {
          setSearchResults([]);
          setSearchFailed(true);
        }
      } catch {
        if (seq !== searchSeq.current) return;
        setSearchResults([]);
        setSearchFailed(true);
      } finally {
        if (seq === searchSeq.current) setSearching(false);
      }
    }, 300);
  }, []);

  useEffect(() => { search(searchQuery); }, [searchQuery, search]);

  // A pending search must not outlive the editor: it would set state on an
  // unmounted component, and in tests fire after jsdom teardown and fail the run.
  useEffect(() => () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
  }, []);

  // The catalogue is fetched on mount by the effect above (an empty query), so
  // the sheet opens on songs, not on «Buscando…». Closing resets the query,
  // which fetches the full list again for the next opening.
  const openSheet = () => { setKeyPickerFor(null); setLastAdded(null); setSheetOpen(true); };
  const closeSheet = () => { setSheetOpen(false); setSearchQuery(""); };

  const addSong = (song: SongResult) => {
    if (songs.some(s => s.songId === song._id)) return;
    setLastAdded(song._id);
    setSongs(prev => [...prev, {
      songId: song._id,
      title: song.title,
      author: song.author,
      key: song.key,
      play_key: song.key,
      previous_keys: song.previous_keys,
    }]);
  };

  // Removing a song can orphan its medley partner — re-normalize tags.
  const removeSong = (idx: number) => setSongs(prev => normalizeMedleyTags(prev.filter((_, i) => i !== idx), uid));

  const setPlayKey = (idx: number, play_key: string) => {
    setSongs(prev => prev.map((s, i) => i === idx ? { ...s, play_key } : s));
    setKeyPickerFor(null);
  };

  const save = async (submitStatus: "draft" | "pending") => {
    setSavingAs(submitStatus);
    try {
      const res = await fetch("/api/me/proposals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roleId: roleDoc._id,
          // The observed state of the ONE shared proposal for this service. The
          // server refuses the save unless it is still exactly this (or, for
          // `none`, unless no proposal exists yet — the deterministic-id create
          // is then the mutex between co-leads). Service type/date are derived
          // server-side from the authorized role, never sent from here.
          observed: proposalId && rev
            ? { state: "single", id: proposalId, rev }
            : { state: "none" },
          songs: songs.map(s => ({ songId: s.songId, play_key: s.play_key, medley_tag: s.medley_tag })),
          // Sent ONLY on a first submission, when no proposal document exists yet
          // (Child A §2). Once one does, the private note is a thread message and
          // the composer below is where it is written.
          //
          // The PAYLOAD is conditioned, not just the rendering: `leadNotes` is a
          // one-time initializer re-sent verbatim on every save, so after the lead
          // posts a message the mirror moves the stored value and this stale copy
          // would read as a deliberate edit — resurrecting the pre-post note as a
          // new bubble and mailing it. Conditioning the render alone leaves that
          // payload in place and makes the server rule unsound.
          leadNotes: proposalId ? "" : leadNotes,
          teamNotes,
          // ADR-0087. Always sent: this editor read it (`getSharedProposal`), so
          // what it sends is what the lead sees, cleared included.
          pastorMessage: pastorDraft,
          status: submitStatus,
        }),
      });

      // 409 = someone else changed the shared proposal since we loaded it (or it
      // was approved). Do NOT clear the editor — surface a non-destructive reload
      // banner so the lead can copy anything unsaved before reloading.
      if (res.status === 409) {
        setStaleReload(true);
        return;
      }
      if (!res.ok) throw new Error();
      const data: {
        _id?: string;
        status: ProposalStatus;
        _rev?: string | null;
        messages?: ThreadMessage[] | null;
      } = await res.json();
      setStatus(data.status);
      if (data._id) setProposalId(data._id);
      // The save landed, so what is on screen IS the saved state. Seeded with
      // the id the server just minted, not the one this closure captured: on a
      // FIRST save those differ, and the old `null` would keep `leadNotes` in
      // the fingerprint that the next render no longer puts there.
      setInitialSnap(proposalSnapshot(songs, teamNotes, leadNotes, data._id ?? proposalId, pastorDraft));
      // No fresh revision means the next save cannot be guarded: force a reload
      // rather than let it fall back to an unguarded observation.
      if (data._rev) setRev(data._rev);
      else setStaleReload(true);
      // A first submission that carried a note mints the first message. Adopt it
      // so the thread the editor is about to reveal shows what was just written,
      // instead of "Aún no hay mensajes." — `null` means the read-back failed,
      // so keep what is on screen.
      if (data.messages) setMessages(data.messages);
      flashSavedAs(submitStatus);
      router.refresh();
    } catch {
      showToast("Error al guardar", false);
    } finally {
      setSavingAs(null);
    }
  };

  /**
   * Post one message into the thread.
   *
   * Rethrows on failure so `<ProposalThread>` keeps the composer's text — its
   * own catch is what shows the error. Clearing on failure would lose what the
   * lead wrote, which is the one thing this channel promises not to do.
   *
   * **Adopts the fresh revision only when `observedRev` matches the pin.** The
   * lead's OWN post moves `_rev`, so a blanket pin guarantees a 409 on their
   * next save and a reload that discards the in-progress setlist — on the
   * feature's primary action. And a content comparison is not a substitute:
   * `POST /api/me/proposals` writes `songs`, `status`, `team_notes` AND `pastor_message` in one
   * patch — `lead_notes` was in this list until Child B froze it, and the
   * argument rests on the others — so "identical songs" proves only that songs did
   * not move; adopting on that would let this editor's stale `teamNotes`
   * initializer destroy a co-lead's message with no 409 and no banner.
   *
   * Residual, named not closed: the append carries no revision precondition, so
   * a co-lead commit inside the route's read→commit window still lets this
   * editor adopt a revision whose parent it never saw. Milliseconds, and
   * conditioning the append would reintroduce the 409 it exists to avoid.
   */
  const postMessage = useCallback(async (body: string) => {
    if (!proposalId) throw new Error("no proposal");
    const res = await fetch(`/api/me/proposals/${encodeURIComponent(proposalId)}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body }),
    });
    if (!res.ok) throw new Error("post failed");
    // `messages: null` means the post landed but the read-back did not — not an
    // empty thread. Typed so the distinction survives the next edit.
    const data: {
      messages?: ThreadMessage[] | null;
      rev?: string | null;
      observedRev?: string | null;
    } = await res.json();
    // `null` = the post landed but the read-back did not. Keep the thread on
    // screen rather than blanking it; the message is stored either way.
    if (data.messages) setMessages(data.messages);
    if (data.rev && data.observedRev && data.observedRev === rev) setRev(data.rev);
  }, [proposalId, rev]);

  const isApproved  = status === "approved";

  // ADR-0087: offered while the service has no pastor's message, and kept
  // whenever this proposal holds one (stored, or being typed).
  const showPastorField =
    !isApproved && (!pastorMessage || !!proposal?.pastor_message?.trim() || !!pastorDraft.trim());

  // Unsaved work. Not tracked once approved: the editor is read-only there, so a
  // warning the member cannot act on is noise, and the action bar that would
  // show it is not rendered.
  const dirty =
    !isApproved &&
    proposalSnapshot(songs, teamNotes, leadNotes, proposalId, pastorDraft) !== initialSnap;

  // Leaving with unsaved work asks first, in the page's own dialog: «Volver», any link of the app
  // (cancelled before the router sees it, and opened from the dialog) or the browser's Back (below).
  // Closing the tab or reloading only allows the browser's own question.
  const [leave, setLeave] = useState({ open: false, to: "/me" });
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    const onClick = (e: MouseEvent) => {
      const to = pageLinkOf(e);
      if (to === null) return;
      // Only that: the press still reaches whatever closes on it (the avatar's menu).
      e.preventDefault();
      setLeave({ open: true, to });
    };
    window.addEventListener("beforeunload", onUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty]);

  // Back cannot be cancelled, so the first unsaved change puts one more history entry for this same page on
  // top, and Back lands on the page instead of leaving it. There it asks, and «Salir» goes where «Volver»
  // goes. The entry stays after a save (taking it out is a `back()` that would race the next change): Back
  // steps over it, and leaving from here replaces it.
  const spare = useRef(false);
  // Opened ON that entry (Back from another page, a reload): it is still a spare one, to be stepped over.
  useEffect(() => { if (window.history.state?.[SPARE]) spare.current = true; }, []);
  const dirtyNow = useRef(dirty);
  useEffect(() => {
    dirtyNow.current = dirty;
    if (!dirty || spare.current) return;
    spare.current = true;
    // The router's own state goes with it, or Next reloads the page on the way back.
    window.history.pushState({ ...window.history.state, [SPARE]: true }, "");
  }, [dirty]);
  useEffect(() => {
    const here = window.location.pathname;
    const onPop = () => {
      // Another page (a jump of several entries): it is already gone.
      if (!spare.current || window.location.pathname !== here) return;
      if (dirtyNow.current) {
        window.history.pushState({ ...window.history.state, [SPARE]: true }, "");
        setLeave({ open: true, to: "/me" });
      } else {
        spare.current = false;
        window.history.back();
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const goTo = (to: string) => (spare.current ? router.replace(to) : router.push(to));
  const leaveEditor = () => {
    if (dirty) setLeave({ open: true, to: "/me" });
    else goTo("/me");
  };

  const serviceLabel =
    roleDoc.service_type === "sunday"   ? "Domingo" :
    roleDoc.service_type === "saturday" ? "Sábado"  :
    (roleDoc.service_name ?? "Servicio Especial");

  // 16 px on a phone, the design's size from `sm` up (F3): WebKit auto-zooms any
  // focused control under 16 px and never zooms back, which pushed the tab bar off
  // screen on the simulator. `inputFontSize.test.ts` is the guard.
  const inputCls = "w-full px-3 py-2 rounded-lg border border-accent/20 bg-transparent font-body text-[16px] sm:text-sm focus:outline-none focus:border-accent transition-colors placeholder:text-placeholder";

  return (
    <div className="space-y-8">

      {/* Header */}
      <div>
        <Button variant="ghost" size="sm" onClick={leaveEditor} className="-ml-3 mb-4">
          <ArrowLeftIcon />
          Volver
        </Button>

        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="font-display text-2xl md:text-3xl font-semibold">Propuesta de Setlist</h1>
            <p className="font-body text-sm text-mono-400 mt-1">
              {/* The date already opens with the weekday: only a special has a name to add. */}
              {roleDoc.service_type === "special" && `${serviceLabel} · `}{capitalize(formatServiceDate(roleDoc.service_date))}
            </p>
          </div>
          {status === "approved" ? (
            <ApprovedStamp proposalId={proposalId} label={STATUS_LABEL.approved} />
          ) : (
            <span className={`font-label text-[12px] px-3 py-1.5 rounded-full shrink-0 ${STATUS_STYLE[status]}`}>
              {STATUS_LABEL[status]}
            </span>
          )}
        </div>
      </div>

      {/* Shared-proposal contributors — this is ONE setlist all leads co-edit */}
      {otherContributors.length > 0 && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg border border-accent/20 bg-accent/5">
          <UserIcon />
          <p className="font-body text-xs text-accent">
            Propuesta compartida · editada también por {otherContributors.join(", ")}
          </p>
        </div>
      )}

      {/* The one thing that waits on the lead, above everything else. It stays in the conversation below too. */}
      {review && (
        <section
          ref={reviewRef}
          tabIndex={-1}
          aria-labelledby={reviewTitleId}
          className="space-y-1.5 rounded-xl border border-warning-fg/40 bg-warning-fg/10 p-4 focus:outline-none"
        >
          <h2 id={reviewTitleId} className="flex items-center gap-1.5 font-label text-xs uppercase tracking-widest text-warning-strong">
            <UndoIcon size={12} />
            Te pidieron cambios
          </h2>
          <p className="whitespace-pre-wrap font-body text-[16px] leading-snug text-ink">{review.body}</p>
          <p className="font-body text-[13px] text-ink-muted">{review.author_name || "Admin"}</p>
        </section>
      )}

      {/* The pastor's message, pinned above everything the lead decides: it is
          what the set is built around. Admins edit it from the service card. */}
      {pastorMessage && (
        <section className="rounded-xl border border-surface-accent-30 bg-accent/5 p-4 space-y-1.5">
          <h2 className="font-label text-xs uppercase tracking-widest text-accent">Mensaje del pastor</h2>
          <p className="font-body text-sm text-ink-muted/90 whitespace-pre-wrap">{pastorMessage}</p>
        </section>
      )}

      {/* Stale-reload banner (409: a co-lead changed the shared proposal, or it
          was approved). Non-destructive — the editor keeps the lead's unsaved work. */}
      {staleReload && (
        <div className="rounded-xl border border-recency-fg/40 bg-recency-fg/10 p-4 space-y-2">
          <p className="font-body text-sm font-semibold text-recency-strong">Propuesta actualizada</p>
          <p className="font-body text-sm text-recency-faint/90">
            Otro líder actualizó esta propuesta compartida (o ya fue aprobada). Recarga para ver
            los cambios antes de volver a guardar.
          </p>
          <Button variant="secondary" size="sm" className="mt-1" onClick={() => { setStaleReload(false); router.refresh(); }}>
            Recargar
          </Button>
        </div>
      )}

      {/* The private lead ↔ admin conversation, replacing the old "Comentarios
          del admin" banner. Rendered whenever a document exists and NOT gated on
          status or on a field being non-empty: the block it replaces was gated on
          `changes_requested && admin_notes`, and inheriting that would hide the
          thread on a `pending` proposal, which is where the conversation happens.

          Before the document exists there is no composer — the "Notas privadas"
          textarea below stands in, and nothing is buffered client-side. */}
      {proposalId && (
        <ProposalThread
          // The admins' pre-proposal messages first (ADR-0065); the thread orders
          // the whole list by `at`. Kept out of `messages` state on purpose: every
          // post's read-back replaces that state with the PROPOSAL's thread only.
          messages={[...(earlierMessages ?? []), ...messages]}
          viewerId={currentUserId}
          viewerRole="lead"
          serviceDate={roleDoc.service_date}
          onPost={postMessage}
        />
      )}

      {/* Before the proposal exists there is no document to post into, but the
          admins may already have written here — what the pastor shared, say.
          The lead reads it now, while choosing songs, and answers through the
          "Notas privadas" field below, which opens the proposal's thread. */}
      {!proposalId && (earlierMessages?.length ?? 0) > 0 && (
        <ProposalThread
          messages={earlierMessages}
          viewerId={currentUserId}
          viewerRole="lead"
          title="Mensajes de los admins"
          serviceDate={roleDoc.service_date}
          readOnlyHint="Para responder, escribe en «Notas privadas para revisión» al guardar tu propuesta."
        />
      )}

      {/* Song list */}
      <div className="space-y-3">
        <h2 className="font-label text-xs uppercase tracking-widest text-mono-500">Lista de canciones</h2>

        {songs.length === 0 && (
          <div className="flex flex-col items-center py-8 gap-3 text-mono-600">
            <MusicNoteIcon size={32} strokeWidth={1.5} />
            <p className="font-body text-sm text-center">
              Aún no hay canciones. Agrégalas con «Agregar canción».
            </p>
          </div>
        )}

        {songs.length > 0 && (
        <div ref={rowsRef}>
        {songs.map((song, idx) => {
          const nextSong = songs[idx + 1];
          const linked = !!song.medley_tag && !!nextSong?.medley_tag && song.medley_tag === nextSong.medley_tag;
          const inMedley = !!song.medley_tag;
          const shownKey = formatKey(song.play_key);
          return (
          <Fragment key={song.songId}>
          <div
            data-reorder-row=""
            className={`flex items-center gap-2 pl-1 pr-2 py-2.5 md:gap-3 md:pr-4 md:py-3 rounded-xl border data-[reorder-held]:border-accent/40 data-[reorder-held]:bg-surface-raised data-[reorder-held]:shadow-xl ${idx > 0 ? "mt-1.5" : ""} ${
              inMedley ? "border-accent/30 bg-accent/[0.07]" : "border-edge-accent-subtle bg-accent/5"
            }`}
          >
            {/* The position, and under it the grip that drags the row: one column for both. */}
            <div
              {...(isApproved ? {} : grip(idx))}
              className={`-my-2.5 flex w-9 shrink-0 select-none flex-col items-center justify-center gap-0.5 self-stretch text-mono-400 ${isApproved ? "" : "cursor-grab active:cursor-grabbing"}`}
            >
              <span className="font-label text-xs text-mono-500 tabular-nums">{idx + 1}</span>
              {!isApproved && <GripIcon />}
            </div>

            {/* Up / down, for who cannot drag. Icon buttons keep a 36 px target each; the
                pair overlaps the row's padding so the row stays as tall as its three lines of text. */}
            {!isApproved && (
              <div className="flex flex-col -my-2 shrink-0">
                <Button
                  variant="icon"
                  onClick={() => moveSong(idx, idx - 1)}
                  disabled={idx === 0}
                  aria-label={`Mover arriba: ${song.title}`}
                >
                  <ChevronUpIcon />
                </Button>
                <Button
                  variant="icon"
                  onClick={() => moveSong(idx, idx + 1)}
                  disabled={idx === songs.length - 1}
                  aria-label={`Mover abajo: ${song.title}`}
                >
                  <ChevronDownIcon />
                </Button>
              </div>
            )}

            {/* Song info */}
            <div className="flex-1 min-w-0">
              <p className="font-body text-sm font-semibold truncate">{song.title}</p>
              <p className="font-body text-xs text-mono-400 truncate">{song.author}</p>
              {!isApproved && keyHistories[song.songId]?.total === 0 && (
                <p className="mt-0.5 font-body text-xs text-ink-muted">{songKeyHistoryCopy.never}</p>
              )}
              {!isApproved && keyHistories[song.songId]?.total > 0 && (
                <Button
                  variant="disclosure"
                  size="sm"
                  className="mt-1.5 min-h-9 whitespace-nowrap"
                  aria-haspopup="dialog"
                  aria-label={`${songKeyHistoryCopy.button} de ${song.title}: ${songKeyHistoryCopy.times(keyHistories[song.songId].total)}`}
                  onClick={() => { setKeyPickerFor(null); setKeysFor(song.songId); setKeysOpen(true); }}
                >
                  <span className="text-accent">{songKeyHistoryCopy.button}</span>
                  {/* The narrowest phones keep the words; the sheet opens on the number. */}
                  <span className="hidden font-normal text-ink-muted min-[380px]:inline">{songKeyHistoryCopy.times(keyHistories[song.songId].total)}</span>
                  <ChevronRightIcon size={12} className="-ml-1 text-accent" />
                </Button>
              )}
              {!keyHistories[song.songId] && !!song.previous_keys?.length && (
                <p className="font-body text-xs text-mono-500 mt-0.5">
                  Tonos anteriores: <span className="text-accent/80">{formatKeys(song.previous_keys)}</span>
                </p>
              )}
            </div>

            {/* Key picker: the row's key as a small button, a popover of pills under it */}
            {!isApproved && (
              <div
                className="relative shrink-0"
                ref={keyPickerFor === song.songId ? keyPickerRef : undefined}
              >
                <Button
                  variant="secondary"
                  size="sm"
                  aria-expanded={keyPickerFor === song.songId}
                  aria-label={`Tono de ${song.title}: ${shownKey}`}
                  onClick={(e) => { e.stopPropagation(); setKeyPickerFor(keyPickerFor === song.songId ? null : song.songId); }}
                  onMouseDown={e => e.stopPropagation()}
                  className="min-w-[2.75rem]"
                >
                  {shownKey}
                </Button>
                {keyPickerFor === song.songId && (
                  // 17rem: four `sm` pills of «C♯m» at 13 px semibold (about 28 px
                  // of glyphs, 24 px padding, 2 px border — 54 px) in 1fr tracks of
                  // 56 px after the grid's gaps and the popover's padding. 36 px pills
                  // 8 px apart: under a finger each answers 44 and none reaches its neighbour.
                  <div className="absolute right-0 top-full mt-1.5 z-30 bg-surface-overlay-deepest border border-accent/20 rounded-xl shadow-2xl p-2.5 w-[17rem]">
                    <div className="grid grid-cols-4 gap-2" role="group" aria-label={`Elegir tono de ${song.title}`}>
                      {keyOptionsFor(song).map(k => (
                        <Button
                          key={k}
                          variant="pill"
                          size="sm"
                          active={k === song.play_key}
                          onClick={() => setPlayKey(idx, k)}
                          className="min-h-9"
                        >
                          {formatKey(k)}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {isApproved && (
              <span className="font-label text-xs px-2 py-0.5 rounded-full border border-accent/20 text-accent shrink-0">
                {shownKey}
              </span>
            )}

            {/* Remove */}
            {!isApproved && (
              <Button
                variant="icon"
                tone="danger"
                onClick={() => removeSong(idx)}
                aria-label={`Quitar ${song.title}`}
                title="Quitar"
                className="-mr-1"
              >
                <CloseIcon />
              </Button>
            )}
          </div>

          {/* Medley link toggle between consecutive songs */}
          {idx < songs.length - 1 && !isApproved && (
            <div data-reorder-gap="" className="-my-0.5 flex items-center justify-center relative z-10">
              <button
                type="button"
                onClick={() => toggleMedleyLink(idx, idx + 1)}
                title={linked ? "Desagrupar medley" : "Agrupar en medley"}
                aria-label={linked ? "Desagrupar medley" : "Agrupar en medley"}
                className={`brand-hit flex items-center gap-1 px-2.5 py-1 rounded-full border transition-colors duration-fast ${
                  linked
                    ? "border-accent/30 bg-surface-base text-accent/70"
                    : "border-dashed border-mono-700/40 bg-surface-base text-mono-600/50 hover:border-accent/30 hover:text-accent/50"
                }`}
              >
                <ChainLinkIcon strokeWidth={linked ? 2.5 : 1.5} />
                {linked && <span className="ml-0.5 font-label text-[12px]">Medley</span>}
              </button>
            </div>
          )}

          {/* Static medley indicator when approved (read-only) */}
          {idx < songs.length - 1 && isApproved && linked && (
            <div className="-my-0.5 flex items-center justify-center relative z-10">
              <span className="flex items-center gap-1 px-2 py-0.5 rounded-full border border-accent/30 bg-surface-base text-accent/70">
                <ChainLinkIcon strokeWidth={2.5} />
                <span className="ml-0.5 font-label text-[12px]">Medley</span>
              </span>
            </div>
          )}
          </Fragment>
          );
        })}
        </div>
        )}

        {/* Add a song: opens the search sheet */}
        {!isApproved && (
          <Button
            variant="secondary"
            size="lg"
            className="w-full"
            aria-haspopup="dialog"
            aria-expanded={sheetOpen}
            onClick={openSheet}
          >
            <PlusIcon />
            Agregar canción
          </Button>
        )}
      </div>

      {/* The pastor's message (ADR-0087): the leads are who receive it, so they
          hand it in here, and approval moves it to the service's ONE field — only
          when that field is empty. With the service's already set (pinned above),
          a field that would never be copied is not offered, unless this proposal
          already holds text, which is never hidden from its author: the help
          then says plainly that it does not replace the service's. */}
      {showPastorField && (
        <div className="space-y-2">
          <label htmlFor={pastorMessageId} className="font-label text-xs uppercase tracking-widest text-mono-500">
            Mensaje del pastor <span className="normal-case tracking-normal text-mono-600">(opcional)</span>
          </label>
          <textarea
            id={pastorMessageId}
            className={`${inputCls} resize-none`}
            rows={4}
            maxLength={PROPOSAL_NOTES_MAX}
            placeholder="Si el pastor compartió un mensaje para este servicio, pégalo aquí."
            value={pastorDraft}
            onChange={e => setPastorDraft(e.target.value)}
          />
          <p className="font-body text-xs text-mono-600">
            {pastorMessage
              ? "El servicio ya tiene mensaje del pastor (arriba); este no lo reemplaza. Si cambió, avísale a un admin."
              : "Lo verá todo el equipo en la tarjeta del servicio cuando se apruebe la propuesta."}
          </p>
        </div>
      )}

      {/* Team message */}
      {!isApproved && (
        <div className="space-y-2">
          <label htmlFor={teamNotesId} className="font-label text-xs uppercase tracking-widest text-mono-500">
            Mensaje para el equipo <span className="normal-case tracking-normal text-mono-600">(opcional)</span>
          </label>
          <textarea
            id={teamNotesId}
            className={`${inputCls} resize-none`}
            rows={3}
            placeholder="Comparte un versículo, una reflexión o algo que quieras decirle al equipo…"
            value={teamNotes}
            onChange={e => setTeamNotes(e.target.value)}
          />
          <p className="font-body text-xs text-mono-600">
            Se mostrará al equipo cuando se apruebe la propuesta.
            {showPastorField && " Para el mensaje del pastor usa el campo de arriba."}
          </p>
        </div>
      )}

      {/* Private review notes — the FIRST-submission stand-in for the thread
          composer, which needs a document that does not exist yet. Retained on
          purpose: deleting it would also empty the "Nueva propuesta" admin email,
          whose body is this value. Once the proposal exists, the conversation
          moves to <ProposalThread> below. */}
      {!proposalId && (
        <div className="space-y-2">
          <label htmlFor={leadNotesId} className="font-label text-xs uppercase tracking-widest text-mono-500">
            Notas privadas para revisión <span className="normal-case tracking-normal text-mono-600">(opcional)</span>
          </label>
          <textarea
            id={leadNotesId}
            className={`${inputCls} resize-none`}
            rows={3}
            placeholder="Contexto o peticiones especiales solo para los admins…"
            value={leadNotes}
            onChange={e => setLeadNotes(e.target.value)}
          />
          <p className="font-body text-xs text-mono-600">Solo las verán los admins que revisan la propuesta.</p>
        </div>
      )}

      {/* Approved: the lead's pastor's message, read-only — unless it is exactly
          the service's, already pinned at the top (no double). */}
      {isApproved && pastorDraft.trim() && pastorDraft.trim() !== (pastorMessage ?? "").trim() && (
        <div className="space-y-1">
          <p className="font-label text-xs uppercase tracking-widest text-accent">Mensaje del pastor que mandaron</p>
          <p className="font-body text-sm text-mono-300 whitespace-pre-wrap">{pastorDraft.trim()}</p>
        </div>
      )}

      {isApproved && teamNotes && (
        <div className="space-y-1">
          <p className="font-label text-xs uppercase tracking-widest text-accent">Mensaje para el equipo</p>
          <p className="font-body text-sm text-mono-300 whitespace-pre-wrap">{teamNotes}</p>
        </div>
      )}

      {/* Approved banner */}
      {isApproved && (
        <div className="flex items-center gap-2 px-4 py-3 rounded-xl border border-positive-deep/20 bg-positive-deep/5 text-positive-strong">
          <CheckIcon size={16} className="shrink-0" />
          <p className="font-body text-sm font-semibold">
            Propuesta aprobada — el setlist ha sido publicado
          </p>
        </div>
      )}

      {/* Sticky action bar */}
      {!isApproved && (
        <div data-screen-foot="" className="sticky bottom-[var(--bottom-nav-h,0px)] -mx-6 px-6 py-4 bg-surface-base/95 backdrop-blur-sm border-t border-surface-accent-faint z-10">
          {dirty && !saving && (
            <p className="mb-2 font-body text-sm font-semibold text-warning-strong">
              Cambios sin guardar
            </p>
          )}
          {/* The pressed button says it to the eye; this region, to a screen reader. */}
          <p role="status" className="sr-only">
            {savedAs === "pending" ? "Propuesta enviada" : savedAs === "draft" ? "Borrador guardado" : ""}
          </p>
          <div className="flex gap-3">
            <Button
              variant="secondary"
              size="lg"
              className="flex-1"
              disabled={saving}
              busy={savingAs === "draft"}
              busyLabel="Guardando…"
              done={savedAs === "draft" && !dirty}
              onClick={() => save("draft")}
            >
              Guardar borrador
            </Button>
            <Button
              variant="primary"
              size="lg"
              className="flex-1"
              disabled={saving || songs.length === 0}
              busy={savingAs === "pending"}
              busyLabel="Enviando…"
              done={savedAs === "pending" && !dirty}
              doneLabel="Enviada"
              onClick={() => setConfirmSubmit(true)}
            >
              Enviar propuesta
            </Button>
          </div>
        </div>
      )}

      {/* Song search sheet. A sheet on a phone and a modal from `sm` up, so the
          results get the whole screen instead of a 256 px box over the list. It
          stays open after an add: picking four songs is one trip, and the row
          just added turns its + into a ✓. */}
      <CueDialog open={sheetOpen} mode="sheet" size="md" title="Agregar canción" label="Agregar canción" onDismiss={closeSheet}>
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="px-5 pt-5 pb-3">
            <div className="brand-search-console">
              {/* `autoFocus`: focus lands on the box rather than on the dialog's own
                  close button (its entry focus yields to a focus already inside). */}
              <input
                autoFocus
                type="search"
                aria-label="Buscar canción"
                placeholder="Buscar por título o artista…"
                autoComplete="off"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full bg-transparent px-3 py-2.5 font-body text-[16px] sm:text-sm text-ink placeholder:text-placeholder focus:outline-none"
              />
            </div>
          </div>
          {/* The rows stay mounted while a newer search is out (the list is only
              marked busy), so a keystroke never blanks a full screen of results
              and loses its scroll position. */}
          <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
            {searchFailed && (
              <p role="alert" className="font-body text-sm text-negative-fg text-center py-6">
                No se pudieron cargar las canciones. Revisa tu conexión o vuelve a entrar.
              </p>
            )}
            {!searchFailed && searchResults.length === 0 && (
              <p className="font-body text-sm text-mono-500 text-center py-6">{searching ? "Buscando…" : "Sin resultados"}</p>
            )}
            {!searchFailed && searchResults.length > 0 && (
              <ul className={`divide-y divide-ink-dim/10 transition-opacity duration-fast ${searching ? "opacity-60" : ""}`} aria-label="Resultados" aria-busy={searching || undefined}>
                {searchResults.map(song => {
                  const already = songs.some(s => s.songId === song._id);
                  return (
                    <li key={song._id}>
                      <button
                        type="button"
                        onClick={() => !already && addSong(song)}
                        // Not `disabled`: the row that was just pressed keeps the focus, and says «en lista».
                        aria-disabled={already || undefined}
                        aria-label={already ? `${song.title} — en lista` : `Agregar ${song.title}`}
                        className={`w-full flex items-center gap-3 px-2 py-3 text-left rounded-lg transition-colors duration-fast ease-out-brand ${
                          already ? "cursor-default" : "hover:bg-accent/5"
                        }`}
                      >
                        <div className="flex-1 min-w-0">
                          <p className="font-body text-sm font-semibold truncate">{song.title}</p>
                          <p className="font-body text-xs text-mono-400 truncate">{song.author}</p>
                          <p className="font-body text-xs text-mono-500 mt-0.5">
                            {song.previous_keys.length > 0
                              ? <>Tonos anteriores: <span className="text-accent/80">{formatKeys(song.previous_keys)}</span></>
                              : "Sin historial previo"}
                          </p>
                        </div>
                        <span className="font-label text-xs text-mono-500 shrink-0">{formatKey(song.key)}</span>
                        {/* One box for both glyphs, so the row holds still when the + becomes the ✓. */}
                        <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center">
                          {already
                            ? <span className={`flex h-6 w-6 items-center justify-center rounded-full bg-positive-fg/15 text-positive-strong ${lastAdded === song._id ? "animate-pop" : ""}`}><CheckIcon size={14} /></span>
                            : <span className="text-accent"><PlusIcon /></span>}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <div data-screen-foot="" className="flex items-center justify-between gap-3 border-t border-surface-accent-faint px-5 py-3">
            <p role="status" className="font-body text-[15px] font-semibold text-ink tabular-nums">
              {songs.length > 0 && `${songs.length} en la lista`}
            </p>
            <Button variant="primary" onClick={closeSheet}>Listo</Button>
          </div>
        </div>
      </CueDialog>

      <SongKeysSheet
        open={keysOpen && keysIdx >= 0}
        song={songs[keysIdx] ?? null}
        history={keyHistories[keysFor ?? ""] ?? null}
        onPick={(key) => { if (keysIdx >= 0) setPlayKey(keysIdx, key); }}
        onClose={() => setKeysOpen(false)}
      />

      {/* Submit confirmation dialog */}
      <CueDialog open={confirmSubmit} title="Enviar propuesta" size="sm" onDismiss={() => setConfirmSubmit(false)}>
        <div className="space-y-5 p-6">
          <p className="font-body text-sm text-mono-400">
            Vas a enviar {songs.length} canción{songs.length !== 1 ? "es" : ""} para {serviceLabel}. El admin recibirá tu propuesta para revisión.
          </p>
          <ul className="space-y-1 rounded-xl border border-accent/10 bg-accent-deep/10 p-3">
            {songs.map((s, i) => (
              <li key={s.songId} className="flex items-center gap-2">
                <span className="w-4 text-right font-label text-[11px] tabular-nums text-mono-600">{i + 1}</span>
                <span className="flex-1 truncate font-body text-sm">{s.title}</span>
                <span className="shrink-0 font-label text-xs text-accent">{formatKey(s.play_key)}</span>
              </li>
            ))}
          </ul>
          <div className="flex gap-3">
            <Button className="flex-1" onClick={() => setConfirmSubmit(false)}>Cancelar</Button>
            <Button className="flex-1" variant="primary" disabled={saving} onClick={() => { setConfirmSubmit(false); save("pending"); }}>
              Confirmar
            </Button>
          </div>
        </div>
      </CueDialog>

      <CueDialog open={leave.open} title="¿Salir sin guardar?" size="sm" onDismiss={() => setLeave((l) => ({ ...l, open: false }))}>
        <div className="space-y-5 p-6">
          <p className="font-body text-[15px] leading-snug text-ink">Se pierden los cambios que hiciste en esta propuesta.</p>
          <div className="flex gap-3">
            <Button size="lg" variant="primary" className="flex-1" onClick={() => setLeave((l) => ({ ...l, open: false }))}>Seguir editando</Button>
            <Button size="lg" variant="danger" className="flex-1" onClick={() => goTo(leave.to)}>Salir</Button>
          </div>
        </div>
      </CueDialog>
    </div>
  );
}

// ─── Icons ────────────────────────────────────────────────────────────────────

function GripIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" />
      <line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" />
    </svg>
  );
}

function UserIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-accent/70" aria-hidden="true">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}
