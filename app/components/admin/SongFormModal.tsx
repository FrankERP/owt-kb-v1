"use client";

import { useState, useRef, useId, useEffect } from "react";
import type { PortableTextBody } from "@/app/utils/interface";
import { bodyToLyrics } from "@/app/utils/lyrics";
import { normalizeText } from "@/app/utils/normalizeText";
import { chartsFromSong, chartsToPayload, type ChartDraft } from "@/app/utils/songFormCharts";
import { addRow, newRowId, removeRow, rowsFromStored, rowsToPayload, updateRow, type RowDraft } from "@/app/utils/songFormRows";
import { ChordChartsFields } from "@/app/components/admin/ChordChartsFields";
import Button from "@/app/components/ui/Button";
import { COVER_ACCEPT, coverFileProblem } from "@/app/utils/songCoverUpload";
import { songCoverUrl } from "@/app/utils/songCover";
import { confirmLeaveIfUnsaved, useUnsavedGuard } from "@/app/utils/useUnsavedGuard";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface SongTag {
  _id: string;
  name: string;
  slug: { current: string };
}

export interface FormState {
  title: string;
  key: string;
  bpm: string;
  timeSig: string;
  lyrics: string;
  charts: ChartDraft[];
  // Rows carry a client `id` so React keys them by identity, never by position
  // — removing a middle row otherwise leaves the caret in a node that now shows
  // a different link (issue #69).
  referenceLinks: RowDraft[];
  tagIds: string[];
  authorIds: string[];
  // The album cover (ADR-0088). NOT part of `buildPayload`: the song is saved as JSON first and the
  // picked file goes to `POST /api/content/posts/[id]/cover` after (`uploadSongCover`).
  /** The stored cover's URL, shown until another is picked; "" when the song has none. */
  coverUrl: string;
  /** The image picked in this form, sent after the song is saved; null keeps the stored one. */
  coverFile: File | null;
}

interface SongForForm {
  title: string;
  author?: string;
  key?: string;
  bpm?: number | string;
  timeSig?: string;
  body?: PortableTextBody;
  chords?: Array<{ _key?: string; key: string; content: string }>;
  referenceLinks?: Array<{ _key?: string; label?: string; url?: string }>;
  tags?: SongTag[];
  authors?: Array<{ _id: string }>;
  coverUrl?: string | null;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

export const SECTION_LABELS = ["Intro", "Verso", "Pre-Coro", "Coro", "Puente", "Outro"];

export const inputCls =
  "w-full px-3 py-2 rounded-lg border border-accent/20 bg-transparent font-body text-sm focus:outline-none focus:border-accent transition-colors";

export const selectCls =
  "w-full px-3 py-2 rounded-lg border border-accent/20 bg-surface-base font-body text-sm focus:outline-none focus:border-accent transition-colors";

export function blankForm(): FormState {
  return { title: "", key: "", bpm: "", timeSig: "", lyrics: "", charts: [], referenceLinks: [], tagIds: [], authorIds: [], coverUrl: "", coverFile: null };
}

// ADR-0018: lyrics are body; charts are chords. Never copy chords[0] into the
// lyrics field, and never classify lyrics with a chord-marker regex on save.
export function songToForm(song: SongForForm): FormState {
  return {
    title:          song.title ?? "",
    key:            song.key ?? "",
    bpm:            song.bpm?.toString() ?? "",
    timeSig:        song.timeSig ?? "",
    lyrics:         bodyToLyrics(song.body),
    charts:         chartsFromSong(song.chords),
    referenceLinks: rowsFromStored(song.referenceLinks),
    tagIds:         song.tags?.map((t) => t._id) ?? [],
    authorIds:      song.authors?.map((a) => a._id) ?? [],
    coverUrl:       song.coverUrl ?? "",
    coverFile:      null,
  };
}

export function buildPayload(form: FormState) {
  return {
    title: form.title,
    authorIds: form.authorIds,
    key: form.key,
    bpm: form.bpm,
    timeSig: form.timeSig,
    lyrics: form.lyrics,
    chords: chartsToPayload(form.charts),
    referenceLinks: rowsToPayload(form.referenceLinks),
    tagIds: form.tagIds,
  };
}

/**
 * The parent's catalogue plus what this form created, each `_id` once, sorted by
 * name when the form added something. The catalogue itself is de-duplicated too:
 * the create routes are idempotent by slug and answer with the EXISTING doc, and
 * both parents append whatever the POST returns.
 */
function withCreated(catalogue: SongTag[], created: SongTag[]): SongTag[] {
  const byId = new Map<string, SongTag>();
  for (const t of catalogue) if (!byId.has(t._id)) byId.set(t._id, t);
  const known = byId.size;
  for (const t of created) if (!byId.has(t._id)) byId.set(t._id, t);
  const merged = [...byId.values()];
  return byId.size > known ? merged.sort((a, b) => a.name.localeCompare(b.name)) : merged;
}

// ─── SongForm ─────────────────────────────────────────────────────────────────

export function SongForm({
  initial,
  allTags,
  allAuthors,
  onSubmit,
  onClose,
  loading,
  canCreateTag,
  canCreateAuthor,
  withCover = false,
  onDirtyChange,
}: {
  initial?: Partial<FormState>;
  allTags: SongTag[];
  // Required, not defaulted: `SetlistEditor` once mounted this form without
  // them, and a default of `[]` / `async () => null` rendered an artist picker
  // with nothing in it and a «+ Crear» that silently did nothing.
  allAuthors: SongTag[];
  onSubmit: (form: FormState) => void;
  onClose: () => void;
  loading: boolean;
  canCreateTag: (name: string) => Promise<SongTag | null>;
  canCreateAuthor: (name: string) => Promise<SongTag | null>;
  /**
   * Offer the album cover. Only a caller that sends `form.coverFile` after the save passes it
   * (ContentPanel); the setlist's quick «Nueva canción» does not, so it does not show a field it
   * would drop.
   */
  withCover?: boolean;
  /** Tells a host that dismisses this form on its own (a backdrop, a drag) whether a tap would lose typed work. */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [form, setForm]                   = useState<FormState>(() => initial ? { ...blankForm(), ...initial } : blankForm());
  const [creatingTag, setCreatingTag]     = useState(false);
  // Only what THIS form created is state; the catalogue stays a prop. A copy
  // taken at mount froze an empty picker when the form opened before the
  // parent's fetch answered.
  const [createdTags, setCreatedTags]     = useState<SongTag[]>([]);
  const [tagSearch, setTagSearch]         = useState("");
  const [createdAuthors, setCreatedAuthors] = useState<SongTag[]>([]);
  const [authorSearch, setAuthorSearch]   = useState("");
  // The catalogue is 44 artists and growing: with nothing typed the form shows
  // only the song's own chips and a «Ver todos (N)» that unfolds the rest
  // (bloque 5). Typing filters as before; «+ Crear» is in that list.
  const [showAllAuthors, setShowAllAuthors] = useState(false);
  const [showAllTags, setShowAllTags]       = useState(false);
  const [creatingAuthor, setCreatingAuthor] = useState(false);
  const lyricsRef                         = useRef<HTMLTextAreaElement>(null);
  const coverInputRef                     = useRef<HTMLInputElement>(null);
  const [coverError, setCoverError]       = useState<string | null>(null);
  // A preview of the picked file; revoked when another is picked or the form goes away.
  const [coverPreview, setCoverPreview]   = useState<string | null>(null);
  const coverPreviewRef                   = useRef<string | null>(null);
  // The form as it opened, to tell a pasted lyric or a new key from an untouched song (Fable
  // review 2026-12-23, finding 5). A picked cover counts too: a File does not stringify.
  const [baseline]                        = useState(() => JSON.stringify(form));
  const dirty = coverPreview !== null || JSON.stringify(form) !== baseline;
  useUnsavedGuard(dirty && !loading);
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  const cancel = () => { if (confirmLeaveIfUnsaved(dirty && !loading)) onClose(); };
  useEffect(() => () => {
    if (coverPreviewRef.current) URL.revokeObjectURL(coverPreviewRef.current);
  }, []);
  const shownCover = coverPreview ?? songCoverUrl(form.coverUrl, "shelf");

  const pickCover = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    // Cleared so picking the same file again still fires `change`.
    e.target.value = "";
    if (!file) return;
    const problem = coverFileProblem(file);
    setCoverError(problem);
    if (problem) return;
    const url = URL.createObjectURL(file);
    if (coverPreviewRef.current) URL.revokeObjectURL(coverPreviewRef.current);
    coverPreviewRef.current = url;
    setCoverPreview(url);
    setForm((f) => ({ ...f, coverFile: file }));
  };
  const ids = useId();
  const fid = (name: string) => `${ids}-${name}`;
  const localTags    = withCreated(allTags, createdTags);
  const localAuthors = withCreated(allAuthors, createdAuthors);

  const set = (key: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const toggleTag = (id: string) =>
    setForm((f) => ({
      ...f,
      tagIds: f.tagIds.includes(id) ? f.tagIds.filter((t) => t !== id) : [...f.tagIds, id],
    }));

  const toggleAuthor = (id: string) =>
    setForm((f) => ({
      ...f,
      authorIds: f.authorIds.includes(id) ? f.authorIds.filter((a) => a !== id) : [...f.authorIds, id],
    }));

  // All three address a row BY ID. An index would put the identity back in the
  // position, which is the defect (issue #69).
  // The id is minted OUTSIDE the updater: a state updater must be pure, and
  // `addRow` calls `Math.random()`. `songFormCharts.ts`'s consumers do the same.
  const addRefLink = () => {
    const id = newRowId();
    setForm((f) => ({ ...f, referenceLinks: addRow(f.referenceLinks, () => id) }));
  };

  const updateRefLink = (id: string, key: "label" | "url", val: string) =>
    setForm((f) => ({ ...f, referenceLinks: updateRow(f.referenceLinks, id, key, val) }));

  const removeRefLink = (id: string) =>
    setForm((f) => ({ ...f, referenceLinks: removeRow(f.referenceLinks, id) }));

  const handleCreateTag = async () => {
    if (!tagSearch.trim() || creatingTag) return;
    setCreatingTag(true);
    const tag = await canCreateTag(tagSearch.trim());
    if (tag) {
      setCreatedTags((prev) => [...prev, tag]);
      setForm((f) => (f.tagIds.includes(tag._id) ? f : { ...f, tagIds: [...f.tagIds, tag._id] }));
      setTagSearch("");
    }
    setCreatingTag(false);
  };

  const handleCreateAuthor = async () => {
    if (!authorSearch.trim() || creatingAuthor) return;
    setCreatingAuthor(true);
    const author = await canCreateAuthor(authorSearch.trim());
    if (author) {
      setCreatedAuthors((prev) => [...prev, author]);
      // The POST is idempotent by slug, so «+ Crear» on a name that exists
      // answers with that author — which may already be selected.
      setForm((f) => (f.authorIds.includes(author._id) ? f : { ...f, authorIds: [...f.authorIds, author._id] }));
      setAuthorSearch("");
    }
    setCreatingAuthor(false);
  };

  const insertLabel = (label: string) => {
    const ta = lyricsRef.current;
    if (!ta) return;
    const { selectionStart: pos } = ta;
    const text   = form.lyrics;
    const before = text.slice(0, pos);
    const after  = text.slice(pos);
    const prefix = before.length > 0 && !before.endsWith("\n") ? "\n" : "";
    const suffix = after.length > 0 && !after.startsWith("\n") ? "\n" : "";
    const insert = `${prefix}# ${label}${suffix}`;
    const newPos = before.length + insert.length;
    setForm((f) => ({ ...f, lyrics: before + insert + after }));
    requestAnimationFrame(() => ta.setSelectionRange(newPos, newPos));
  };

  const wrapSelection = (marker: string) => {
    const ta = lyricsRef.current;
    if (!ta) return;
    const { selectionStart: start, selectionEnd: end } = ta;
    const text     = form.lyrics;
    const selected = text.slice(start, end);
    const wrapped  = `${marker}${selected}${marker}`;
    setForm((f) => ({ ...f, lyrics: text.slice(0, start) + wrapped + text.slice(end) }));
    requestAnimationFrame(() =>
      selected
        ? ta.setSelectionRange(start, start + wrapped.length)
        : ta.setSelectionRange(start + marker.length, start + marker.length)
    );
  };

  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(form); }} className="space-y-5">
      {/* Title */}
      <div className="space-y-1">
        <label htmlFor={fid("title")} className="font-label text-xs uppercase tracking-widest text-mono-500">Título *</label>
        <input id={fid("title")} className={inputCls} value={form.title} onChange={set("title")} required placeholder="Nombre de la canción" />
      </div>

      {/* Artista (multi-select) */}
      <div className="space-y-2">
        <label htmlFor={fid("artist")} className="font-label text-xs uppercase tracking-widest text-mono-500">Artista</label>
        <input
          id={fid("artist")}
          className={inputCls}
          value={authorSearch}
          onChange={(e) => setAuthorSearch(e.target.value)}
          placeholder="Filtrar o crear artista..."
        />
        {authorSearch.trim() ? (
          <div className="rounded-lg border border-accent/20 divide-y divide-accent/10 max-h-48 overflow-y-auto">
            {localAuthors
              .filter((a) => normalizeText(a.name).includes(normalizeText(authorSearch.trim())))
              .map((author) => {
                const active = form.authorIds.includes(author._id);
                return (
                  <div key={author._id} className="flex items-center gap-3 px-3 py-2 hover:bg-accent/5 transition-colors">
                    <button type="button" onClick={() => toggleAuthor(author._id)} className="flex-1 flex items-center gap-2 text-left">
                      <span className={`font-body font-semibold leading-tight text-xs ${active ? "text-accent" : "text-mono-400"}`}>
                        {author.name}
                      </span>
                    </button>
                    {active && <span className="font-label text-[10px] text-accent shrink-0">✓</span>}
                  </div>
                );
              })}
            <div className="hover:bg-accent/5 transition-colors">
              <button
                type="button"
                onClick={handleCreateAuthor}
                disabled={creatingAuthor}
                className="w-full flex items-center gap-3 px-3 py-2.5 text-left disabled:opacity-50"
              >
                <span className="font-label text-[11px] uppercase tracking-widest text-accent">
                  {creatingAuthor ? "Creando..." : "+ Crear"}
                </span>
                <span className="font-body text-xs text-mono-400 truncate">&quot;{authorSearch}&quot;</span>
              </button>
            </div>
          </div>
        ) : (
          <ChipFold
            items={localAuthors}
            selected={form.authorIds}
            showAll={showAllAuthors}
            onToggleAll={() => setShowAllAuthors((v) => !v)}
            onToggle={toggleAuthor}
            label={(a) => a.name}
          />
        )}
      </div>

      {/* Album cover (ADR-0088) */}
      {withCover && (
        <div className="space-y-2">
          <span className="font-label text-xs uppercase tracking-widest text-mono-500 block">Portada</span>
          <div className="flex items-center gap-4">
            <div className="h-20 w-20 shrink-0 overflow-hidden rounded-lg border border-accent/20 bg-accent/5">
              {shownCover ? (
                // eslint-disable-next-line @next/next/no-img-element -- a blob: preview or a sized Sanity URL
                <img src={shownCover} alt="" className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center font-label text-[10px] uppercase tracking-widest text-mono-500">
                  Sin portada
                </div>
              )}
            </div>
            <div className="min-w-0 space-y-1">
              <Button type="button" variant="secondary" size="sm" onClick={() => coverInputRef.current?.click()}>
                {shownCover ? "Cambiar portada" : "Elegir portada"}
              </Button>
              <p className="font-body text-xs text-mono-500">
                {form.coverFile ? form.coverFile.name : "Cuadrada, la del álbum. JPEG, PNG, WebP o GIF, hasta 5 MB."}
              </p>
              {coverError && <p role="alert" className="font-body text-xs text-negative-fg">{coverError}</p>}
            </div>
          </div>
          <input
            ref={coverInputRef}
            id={fid("cover")}
            type="file"
            accept={COVER_ACCEPT}
            // `hidden`, not `sr-only`: the button opens it, and an absolute 1px input could escape a
            // scroller (hiddenControlContainment.test.ts).
            className="hidden"
            aria-label="Portada"
            onChange={pickCover}
          />
        </div>
      )}

      {/* Key + BPM + Time Sig */}
      <div className="grid grid-cols-3 gap-3">
        <div className="space-y-1">
          <label htmlFor={fid("key")} className="font-label text-xs uppercase tracking-widest text-mono-500">Tonalidad</label>
          <input id={fid("key")} className={inputCls} value={form.key} onChange={set("key")} placeholder="Ej: C, Am" />
        </div>
        <div className="space-y-1">
          <label htmlFor={fid("bpm")} className="font-label text-xs uppercase tracking-widest text-mono-500">BPM</label>
          <input id={fid("bpm")} className={inputCls} type="number" value={form.bpm} onChange={set("bpm")} placeholder="120" />
        </div>
        <div className="space-y-1">
          <label htmlFor={fid("timesig")} className="font-label text-xs uppercase tracking-widest text-mono-500">Comp.</label>
          <input id={fid("timesig")} className={inputCls} value={form.timeSig} onChange={set("timeSig")} placeholder="4/4" />
        </div>
      </div>

      {/* Lyrics */}
      <div className="space-y-0">
        <label htmlFor={fid("lyrics")} className="font-label text-xs uppercase tracking-widest text-mono-500 block mb-1">Letra</label>
        <div className="flex items-center gap-1 flex-wrap px-2 py-1.5 rounded-t-lg border border-accent/20 border-b-0 bg-accent/5">
          {SECTION_LABELS.map((label) => (
            <button
              key={label}
              type="button"
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => insertLabel(label)}
              className="font-label text-[10px] uppercase tracking-widest px-2 py-1 rounded border border-surface-accent-20 text-mono-500 hover:text-accent hover:border-accent/40 dark:hover:border-surface-accent-20 transition-colors whitespace-nowrap"
            >
              {label}
            </button>
          ))}
          <div className="w-px h-4 bg-accent/20 mx-0.5 shrink-0" />
          <button
            type="button"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => wrapSelection("**")}
            title="Negrita — seleccionar texto y pulsar"
            className="font-body text-sm font-bold w-7 h-7 flex items-center justify-center rounded border border-surface-accent-20 text-mono-500 hover:text-accent hover:border-accent/40 dark:hover:border-surface-accent-20 transition-colors shrink-0"
          >
            B
          </button>
          <button
            type="button"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => wrapSelection("*")}
            title="Cursiva — seleccionar texto y pulsar"
            className="font-body text-sm italic w-7 h-7 flex items-center justify-center rounded border border-surface-accent-20 text-mono-500 hover:text-accent hover:border-accent/40 dark:hover:border-surface-accent-20 transition-colors shrink-0"
          >
            I
          </button>
        </div>
        <textarea
          id={fid("lyrics")}
          ref={lyricsRef}
          className="w-full px-3 py-2 rounded-b-lg border border-edge-control bg-transparent font-mono text-xs leading-relaxed resize-none focus:outline-none focus:border-accent transition-colors"
          rows={14}
          value={form.lyrics}
          onChange={set("lyrics")}
          placeholder={"# Verso 1\nAnte Ti\nPostrado estoy\n\n# Coro\nLínea 1\nLínea 2"}
          spellCheck={false}
        />
        <p className="font-label text-[11px] text-mono-600 uppercase tracking-wide mt-1">
          # Sección · **negrita** · *cursiva* · los cifrados van en Acordes
        </p>
      </div>

      <ChordChartsFields
        charts={form.charts}
        onChange={(charts) => setForm((f) => ({ ...f, charts }))}
        inputCls={inputCls}
        defaultKey={form.key}
        idPrefix={ids}
      />

      {/* Reference Links */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label className="font-label text-xs uppercase tracking-widest text-mono-500">Links de referencia</label>
          <button
            type="button"
            onClick={addRefLink}
            className="font-body font-semibold leading-tight text-xs text-accent hover:text-accent/70 transition-colors"
          >
            + Agregar
          </button>
        </div>
        {form.referenceLinks.length === 0 && (
          <p className="font-body text-xs text-mono-600">Sin links todavía.</p>
        )}
        {form.referenceLinks.map((link, i) => (
          <div key={link.id} className="grid grid-cols-[7rem_1fr_auto] gap-2 items-center">
            <input
              className={inputCls}
              value={link.label}
              onChange={(e) => updateRefLink(link.id, "label", e.target.value)}
              placeholder="Etiqueta"
              aria-label={`Etiqueta del link ${i + 1}`}
            />
            <input
              className={inputCls}
              value={link.url}
              onChange={(e) => updateRefLink(link.id, "url", e.target.value)}
              placeholder="https://..."
              type="url"
              aria-label={`URL del link ${i + 1}`}
            />
            <button
              type="button"
              onClick={() => removeRefLink(link.id)}
              aria-label={`Eliminar link ${i + 1}`}
              className="text-mono-500 hover:text-negative-fg transition-colors text-lg leading-none"
            >
              ×
            </button>
          </div>
        ))}
      </div>

      {/* Tags */}
      <div className="space-y-2">
        <label className="font-label text-xs uppercase tracking-widest text-mono-500">Tags</label>
        <input
          className={inputCls}
          value={tagSearch}
          onChange={(e) => setTagSearch(e.target.value)}
          placeholder="Filtrar o crear tag..."
        />
        {tagSearch.trim() ? (
          <div className="rounded-lg border border-accent/20 divide-y divide-accent/10 max-h-48 overflow-y-auto">
            {localTags
              .filter((t) => normalizeText(t.name).includes(normalizeText(tagSearch.trim())))
              .map((tag) => {
                const active = form.tagIds.includes(tag._id);
                return (
                  <div key={tag._id} className="flex items-center gap-3 px-3 py-2 hover:bg-accent/5 transition-colors">
                    <button type="button" onClick={() => toggleTag(tag._id)} className="flex-1 flex items-center gap-2 text-left">
                      <span className={`font-body font-semibold leading-tight text-xs ${active ? "text-accent" : "text-mono-400"}`}>
                        #{tag.name}
                      </span>
                    </button>
                    {active && <span className="font-label text-[10px] text-accent shrink-0">✓</span>}
                  </div>
                );
              })}
            <div className="hover:bg-accent/5 transition-colors">
              <button
                type="button"
                onClick={handleCreateTag}
                disabled={creatingTag}
                className="w-full flex items-center gap-3 px-3 py-2.5 text-left disabled:opacity-50"
              >
                <span className="font-label text-[11px] uppercase tracking-widest text-accent">
                  {creatingTag ? "Creando..." : "+ Crear"}
                </span>
                <span className="font-body text-xs text-mono-400 truncate">&quot;{tagSearch}&quot;</span>
              </button>
            </div>
          </div>
        ) : (
          <ChipFold
            items={localTags}
            selected={form.tagIds}
            showAll={showAllTags}
            onToggleAll={() => setShowAllTags((v) => !v)}
            onToggle={toggleTag}
            label={(t) => `#${t.name}`}
          />
        )}
      </div>

      {/* Actions */}
      <div className="flex gap-3 pt-1 border-t border-edge-accent-subtle">
        <button
          type="button"
          onClick={cancel}
          className="flex-1 py-2.5 rounded-lg border border-surface-accent-30 font-body font-semibold leading-tight text-sm hover:border-accent dark:hover:border-surface-accent-30 transition-colors"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={loading}
          className="flex-1 py-2.5 rounded-lg bg-surface-accent-solid text-on-fill hover:bg-accent-deep/80 dark:hover:bg-accent/30 font-body font-semibold leading-tight text-sm transition-colors disabled:opacity-50"
        >
          {loading ? "Guardando..." : "Guardar"}
        </button>
      </div>
    </form>
  );
}

/**
 * The catalogue row under «Artista» and «Tags» with nothing typed: the entries
 * this song has (house pills, pressed), then «Ver todos (N)» / «Ver menos» for
 * the rest. A chip the admin has touched stays in the folded row for the life
 * of the form (`touched`), so deselecting one never makes it vanish from under
 * the finger — the next tap puts it back, as the full row always allowed.
 * `EditSongButton` (the song page's editor) keeps its own full chip row for now.
 */
function ChipFold({
  items,
  selected,
  showAll,
  onToggleAll,
  onToggle,
  label,
}: {
  items: SongTag[];
  selected: string[];
  showAll: boolean;
  onToggleAll: () => void;
  onToggle: (id: string) => void;
  label: (item: SongTag) => string;
}) {
  const [touched, setTouched] = useState<ReadonlySet<string>>(() => new Set());
  const shown = showAll
    ? items
    : items.filter((item) => selected.includes(item._id) || touched.has(item._id));
  const folded = items.length - shown.length;
  const toggle = (id: string) => {
    setTouched((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
    onToggle(id);
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {shown.map((item) => (
        <Button key={item._id} variant="pill" size="sm" active={selected.includes(item._id)} onClick={() => toggle(item._id)}>
          {label(item)}
        </Button>
      ))}
      {(folded > 0 || showAll) && (
        <Button variant="ghost" size="sm" onClick={onToggleAll}>
          {showAll ? "Ver menos" : `Ver todos (${items.length})`}
        </Button>
      )}
    </div>
  );
}
