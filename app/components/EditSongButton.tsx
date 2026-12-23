"use client";

import { useCallback, useId, useRef, useState } from "react";
import type React from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import CueDialog from "@/app/components/ui/CueDialog";
import CueDialogStatus from "@/app/components/ui/CueDialogStatus";
import { songToForm } from "@/app/components/admin/SongFormModal";
import { ChordChartsFields } from "@/app/components/admin/ChordChartsFields";
import { chartsToPayload, type ChartDraft } from "@/app/utils/songFormCharts";
import { addRow, newRowId, removeRow, rowsFromStored, rowsToPayload, updateRow, type RowDraft } from "@/app/utils/songFormRows";
import { Post } from "@/app/utils/interface";
import { useToast } from "@/app/components/ui/Toast";
import { normalizeText } from "@/app/utils/normalizeText";
import { writeErrorMessage } from "@/app/utils/writeError";
import { confirmLeaveIfUnsaved, useUnsavedGuard } from "@/app/utils/useUnsavedGuard";

interface SongTag { _id: string; name: string; slug: { current: string }; }
interface SongAuthor { _id: string; name: string; }

interface FormState {
  title: string;
  authorIds: string[];
  key: string;
  bpm: string;
  timeSig: string;
  lyrics: string;
  charts: ChartDraft[];
  // Both row lists carry a client `id` and are keyed by it, never by position —
  // removing a middle row otherwise leaves the caret in a node now showing a
  // different row (issue #69). `RowDraft.label` is the tutorial's title.
  tutorials: RowDraft[];
  referenceLinks: RowDraft[];
  musicalReferenceUrl: string;
  lyricsVideoUrl: string;
  tagIds: string[];
}

type LoadState = "idle" | "loading" | "ready" | "error";

const SECTION_LABELS = ["Intro", "Verso", "Pre-Coro", "Coro", "Puente", "Outro"];

// 16 px on a phone, the design's size from `sm` up (F3): WebKit auto-zooms any
// focused control under 16 px and never zooms back, which pushed the tab bar off
// screen on the simulator. `inputFontSize.test.ts` is the guard.
const inputCls =
  "w-full rounded-lg border border-accent/20 bg-transparent px-3 py-2 font-body text-[16px] sm:text-sm text-ink transition-colors placeholder:text-placeholder focus:border-accent focus:outline-none";

function postToForm(post: Post): FormState {
  const shared = songToForm(post);
  return {
    ...shared,
    tutorials: rowsFromStored(post.tutorials2),
    musicalReferenceUrl: post.musicalReferenceUrl ?? "",
    lyricsVideoUrl: post.lyricsVideoUrl ?? "",
  };
}

export function buildEditSongPayload(form: FormState) {
  return {
    title: form.title,
    authorIds: form.authorIds,
    key: form.key,
    bpm: form.bpm,
    timeSig: form.timeSig,
    lyrics: form.lyrics,
    chords: chartsToPayload(form.charts),
    tutorials: rowsToPayload(form.tutorials).map(({ label, url }) => ({ title: label, url })),
    referenceLinks: rowsToPayload(form.referenceLinks),
    musicalReferenceUrl: form.musicalReferenceUrl.trim(),
    lyricsVideoUrl: form.lyricsVideoUrl.trim(),
    tagIds: form.tagIds,
  };
}

export default function EditSongButton({ post, inline }: { post: Post; inline?: boolean }) {
  const router = useRouter();
  const { data: session } = useSession();
  const fieldId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const lyricsRef = useRef<HTMLTextAreaElement>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<FormState>(() => postToForm(post));
  const [tags, setTags] = useState<SongTag[]>([]);
  const [tagSearch, setTagSearch] = useState("");
  const [tagState, setTagState] = useState<LoadState>("idle");
  const [authors, setAuthors] = useState<SongAuthor[]>([]);
  const [authorSearch, setAuthorSearch] = useState("");
  const [authorState, setAuthorState] = useState<LoadState>("idle");
  const [saving, setSaving] = useState(false);
  // The form as it opened, so a pasted chart is not lost to a backdrop tap (Fable review 2026-12-23).
  const [baseline, setBaseline] = useState<string | null>(null);
  const dirty = open && baseline !== null && JSON.stringify(form) !== baseline;
  useUnsavedGuard(dirty && !saving);
  const dismiss = () => { if (!saving && confirmLeaveIfUnsaved(dirty)) setOpen(false); };
  const [formStatus, setFormStatus] = useState<{ tone: "error" | "pending"; message: string } | null>(null);
  const { toast } = useToast();

  const loadTags = useCallback(async () => {
    if (tagState === "ready" || tagState === "loading") return;
    setTagState("loading");
    try {
      const res = await fetch("/api/content/tags");
      if (!res.ok) throw new Error("tags failed");
      setTags(await res.json());
      setTagState("ready");
    } catch {
      setTagState("error");
    }
  }, [tagState]);

  const loadAuthors = useCallback(async () => {
    if (authorState === "ready" || authorState === "loading") return;
    setAuthorState("loading");
    try {
      const res = await fetch("/api/content/authors");
      if (!res.ok) throw new Error("authors failed");
      setAuthors(await res.json());
      setAuthorState("ready");
    } catch {
      setAuthorState("error");
    }
  }, [authorState]);

  const handleOpen = useCallback(() => {
    const fresh = postToForm(post);
    setForm(fresh);
    setBaseline(JSON.stringify(fresh));
    setFormStatus(null);
    setOpen(true);
    void loadTags();
    void loadAuthors();
  }, [loadAuthors, loadTags, post]);

  const set = (key: keyof FormState) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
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

  // Every one of the six addresses a row BY ID. An index would put the identity
  // back in the position, which is the defect (issue #69).
  // The id is minted OUTSIDE the updater: a state updater must be pure, and
  // `addRow` calls `Math.random()`. `songFormCharts.ts`'s consumers do the same.
  const addTutorial = () => {
    const id = newRowId();
    setForm((f) => ({ ...f, tutorials: addRow(f.tutorials, () => id) }));
  };
  const removeTutorial = (id: string) => setForm((f) => ({ ...f, tutorials: removeRow(f.tutorials, id) }));
  const updateTutorial = (id: string, key: "label" | "url", val: string) =>
    setForm((f) => ({ ...f, tutorials: updateRow(f.tutorials, id, key, val) }));

  // The id is minted OUTSIDE the updater: a state updater must be pure, and
  // `addRow` calls `Math.random()`. `songFormCharts.ts`'s consumers do the same.
  const addRefLink = () => {
    const id = newRowId();
    setForm((f) => ({ ...f, referenceLinks: addRow(f.referenceLinks, () => id) }));
  };
  const removeRefLink = (id: string) => setForm((f) => ({ ...f, referenceLinks: removeRow(f.referenceLinks, id) }));
  const updateRefLink = (id: string, key: "label" | "url", val: string) =>
    setForm((f) => ({ ...f, referenceLinks: updateRow(f.referenceLinks, id, key, val) }));

  const insertLabel = (label: string) => {
    const ta = lyricsRef.current;
    if (!ta) return;
    const { selectionStart: pos } = ta;
    const before = form.lyrics.slice(0, pos);
    const after = form.lyrics.slice(pos);
    const prefix = before.length > 0 && !before.endsWith("\n") ? "\n" : "";
    const suffix = after.length > 0 && !after.startsWith("\n") ? "\n" : "";
    const insert = `${prefix}# ${label}${suffix}`;
    setForm((f) => ({ ...f, lyrics: before + insert + after }));
    requestAnimationFrame(() => ta.setSelectionRange(pos + insert.length, pos + insert.length));
  };

  const wrapSelection = (marker: string) => {
    const ta = lyricsRef.current;
    if (!ta) return;
    const { selectionStart: start, selectionEnd: end } = ta;
    const selected = form.lyrics.slice(start, end);
    const wrapped = `${marker}${selected}${marker}`;
    setForm((f) => ({ ...f, lyrics: form.lyrics.slice(0, start) + wrapped + form.lyrics.slice(end) }));
    requestAnimationFrame(() =>
      selected
        ? ta.setSelectionRange(start, start + wrapped.length)
        : ta.setSelectionRange(start + marker.length, start + marker.length)
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormStatus({ tone: "pending", message: "Guardando cambios…" });
    try {
      const res = await fetch(`/api/content/posts/${post._id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildEditSongPayload(form)),
      });
      if (!res.ok) {
        // The route knows WHICH link is wrong; printing only the generic line
        // made that knowledge unreachable — see `writeError.ts`.
        const message = await writeErrorMessage(res);
        setFormStatus({
          tone: "error",
          message: message ?? "No se pudo guardar. Revisa la conexión e intenta otra vez.",
        });
        return;
      }
      setOpen(false);
      toast({ message: "Canción actualizada." });
      router.refresh();
    } catch {
      setFormStatus({ tone: "error", message: "No se pudo guardar. Revisa la conexión e intenta otra vez." });
    } finally {
      setSaving(false);
    }
  };

  const canEdit = ["super-admin", "admin", "content-editor"].includes((session?.user?.role as string) ?? "");
  if (!canEdit) return null;

  // Accent- and case-insensitive: «un corazon» finds «Un Corazón».
  const authorQuery = normalizeText(authorSearch.trim());
  const tagQuery = normalizeText(tagSearch.trim());
  const filteredAuthors = authors.filter((a) => normalizeText(a.name).includes(authorQuery));
  const filteredTags = tags.filter((t) => normalizeText(t.name).includes(tagQuery));

  return (
    <>
      {inline ? (
        <button
          ref={triggerRef}
          type="button"
          onClick={(e) => { e.stopPropagation(); handleOpen(); }}
          className="flex h-7 w-7 items-center justify-center rounded-full text-mono-500 transition-[color,background-color,transform] duration-fast ease-out-brand hover:bg-accent/10 hover:text-accent active:translate-y-px active:scale-[0.985] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          aria-label={`Editar canción ${post.title}`}
          title="Editar canción"
        >
          <PencilIcon />
        </button>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          onClick={handleOpen}
          className="fixed z-40 flex items-center gap-2 rounded-full border border-accent/30 bg-surface-accent-solid text-on-fill px-4 py-2.5 font-body font-semibold leading-tight text-sm shadow-lg transition-colors hover:bg-accent-deep/80 dark:hover:bg-accent/30"
          // Steps left of the assistant bubble when it is on screen (`--assistant-fab-w`).
          style={{ bottom: "calc(1.5rem + var(--bottom-nav-h, 0px))", right: "calc(1.5rem + var(--assistant-fab-w, 0px))" }}
          aria-label={`Editar canción ${post.title}`}
        >
          <PencilIcon />
          <span>Editar</span>
        </button>
      )}

      <CueDialog
        open={open}
        title="Editar canción"
        label={`Editar canción ${post.title}`}
        restoreFocusRef={triggerRef}
        mode="sheet"
        size="lg"
        onDismiss={dismiss}
      >
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overflow-x-hidden px-5 py-5 sm:px-6">
            {formStatus && <CueDialogStatus tone={formStatus.tone}>{formStatus.message}</CueDialogStatus>}

            <Field label="Título *" id={`${fieldId}-title`}>
              <input id={`${fieldId}-title`} className={inputCls} value={form.title} onChange={set("title")} required />
            </Field>

            <div role="group" aria-labelledby={`${fieldId}-authors-label`} className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <label id={`${fieldId}-authors-label`} htmlFor={`${fieldId}-author-search`} className="font-label text-xs uppercase tracking-widest text-ink-dim">
                  Artistas
                </label>
                {authorState === "error" && (
                  <button type="button" onClick={loadAuthors} className="font-body font-semibold leading-tight text-xs text-accent">
                    Reintentar
                  </button>
                )}
              </div>
              <input id={`${fieldId}-author-search`} className={inputCls} value={authorSearch} onChange={(e) => setAuthorSearch(e.target.value)} placeholder="Filtrar artistas…" />
              {authorState === "loading" && <CueDialogStatus tone="pending">Cargando artistas…</CueDialogStatus>}
              {authorState === "error" && <CueDialogStatus tone="error">No se pudieron cargar los artistas.</CueDialogStatus>}
              <div className="flex flex-wrap gap-1.5">
                {filteredAuthors.map((author) => {
                  const active = form.authorIds.includes(author._id);
                  return (
                    <button
                      key={author._id}
                      type="button"
                      onClick={() => toggleAuthor(author._id)}
                      aria-pressed={active}
                      className={`rounded-full border px-2.5 py-1 font-label text-[11px] uppercase tracking-widest transition-colors ${
                        active ? "border-accent bg-accent/15 text-accent" : "border-accent/20 text-mono-500 hover:border-accent/50"
                      }`}
                    >
                      {author.name}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label="Tonalidad" id={`${fieldId}-key`}>
                <input id={`${fieldId}-key`} className={inputCls} value={form.key} onChange={set("key")} placeholder="C, Am…" />
              </Field>
              <Field label="BPM" id={`${fieldId}-bpm`}>
                <input id={`${fieldId}-bpm`} className={inputCls} type="number" value={form.bpm} onChange={set("bpm")} placeholder="120" />
              </Field>
              <Field label="Compás" id={`${fieldId}-time`}>
                <input id={`${fieldId}-time`} className={inputCls} value={form.timeSig} onChange={set("timeSig")} placeholder="4/4" />
              </Field>
            </div>

            <div className="space-y-0">
              <label htmlFor={`${fieldId}-lyrics`} className="mb-1 block font-label text-xs uppercase tracking-widest text-ink-dim">Letra</label>
              <div role="toolbar" aria-label="Secciones y formato de letra" className="flex flex-wrap items-center gap-1 rounded-t-lg border border-accent/20 border-b-0 bg-accent/5 px-2 py-1.5">
                {SECTION_LABELS.map((label) => (
                  <button key={label} type="button" onPointerDown={(e) => e.preventDefault()} onClick={() => insertLabel(label)}
                    className="whitespace-nowrap rounded border border-accent/15 px-2 py-1 font-body font-semibold leading-tight text-xs text-mono-500 transition-colors hover:border-accent/40 hover:text-accent">
                    {label}
                  </button>
                ))}
                <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-accent/20" />
                <button type="button" aria-label="Aplicar negrita" onPointerDown={(e) => e.preventDefault()} onClick={() => wrapSelection("**")}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-accent/15 font-body text-sm font-bold text-mono-500 transition-colors hover:border-accent/40 hover:text-accent">
                  B
                </button>
                <button type="button" aria-label="Aplicar cursiva" onPointerDown={(e) => e.preventDefault()} onClick={() => wrapSelection("*")}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-accent/15 font-body text-sm italic text-mono-500 transition-colors hover:border-accent/40 hover:text-accent">
                  I
                </button>
              </div>
              <textarea
                id={`${fieldId}-lyrics`}
                ref={lyricsRef}
                className="w-full resize-none rounded-b-lg border border-edge-control bg-transparent px-3 py-2 font-mono text-[16px] sm:text-xs leading-relaxed text-ink transition-colors placeholder:text-placeholder focus:border-accent focus:outline-none"
                rows={14}
                value={form.lyrics}
                onChange={set("lyrics")}
                placeholder={"# Verso 1\nAnte Ti\nPostrado estoy\n\n# Coro\nLínea 1"}
                spellCheck={false}
              />
              <p className="mt-1 font-label text-[11px] uppercase tracking-wide text-mono-600"># Sección · **negrita** · *cursiva* · los cifrados van en Acordes</p>
            </div>

            <ChordChartsFields
              charts={form.charts}
              onChange={(charts) => setForm((f) => ({ ...f, charts }))}
              inputCls={inputCls}
              defaultKey={form.key}
              idPrefix={fieldId}
            />

            <RepeatRows
              title="Tutoriales"
              empty="Sin tutoriales todavía."
              addLabel="Agregar tutorial"
              onAdd={addTutorial}
              rows={form.tutorials.map((tut, i) => ({
                key: tut.id,
                titleLabel: `Título del tutorial ${i + 1}`,
                urlLabel: `URL del tutorial ${i + 1}`,
                title: tut.label,
                url: tut.url,
                onTitle: (value: string) => updateTutorial(tut.id, "label", value),
                onUrl: (value: string) => updateTutorial(tut.id, "url", value),
                onRemove: () => removeTutorial(tut.id),
                removeLabel: `Eliminar tutorial ${i + 1}`,
              }))}
            />

            <RepeatRows
              title="Links de referencia"
              empty="Sin links todavía."
              addLabel="Agregar link de referencia"
              onAdd={addRefLink}
              firstHeader="Etiqueta"
              secondHeader="URL"
              rows={form.referenceLinks.map((link, i) => ({
                key: link.id,
                titleLabel: `Etiqueta del link de referencia ${i + 1}`,
                urlLabel: `URL del link de referencia ${i + 1}`,
                title: link.label,
                url: link.url,
                onTitle: (value: string) => updateRefLink(link.id, "label", value),
                onUrl: (value: string) => updateRefLink(link.id, "url", value),
                onRemove: () => removeRefLink(link.id),
                removeLabel: `Eliminar link de referencia ${i + 1}`,
              }))}
            />

            <Field label="Referencia musical (URL)" id={`${fieldId}-music-ref`}>
              <input id={`${fieldId}-music-ref`} className={inputCls} value={form.musicalReferenceUrl} onChange={(e) => setForm((f) => ({ ...f, musicalReferenceUrl: e.target.value }))} placeholder="https://youtu.be/…" />
            </Field>
            <Field label="Video con letra en español (URL)" id={`${fieldId}-lyrics-ref`}>
              <input id={`${fieldId}-lyrics-ref`} className={inputCls} value={form.lyricsVideoUrl} onChange={(e) => setForm((f) => ({ ...f, lyricsVideoUrl: e.target.value }))} placeholder="https://youtu.be/…" />
            </Field>

            <div role="group" aria-labelledby={`${fieldId}-tags-label`} className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <label id={`${fieldId}-tags-label`} htmlFor={`${fieldId}-tag-search`} className="font-label text-xs uppercase tracking-widest text-ink-dim">
                  Tags
                </label>
                {tagState === "error" && (
                  <button type="button" onClick={loadTags} className="font-body font-semibold leading-tight text-xs text-accent">
                    Reintentar
                  </button>
                )}
              </div>
              <input id={`${fieldId}-tag-search`} className={inputCls} value={tagSearch} onChange={(e) => setTagSearch(e.target.value)} placeholder="Filtrar tags…" />
              {tagState === "loading" && <CueDialogStatus tone="pending">Cargando tags…</CueDialogStatus>}
              {tagState === "error" && <CueDialogStatus tone="error">No se pudieron cargar los tags.</CueDialogStatus>}
              <div className="flex flex-wrap gap-1.5">
                {filteredTags.map((tag) => {
                  const active = form.tagIds.includes(tag._id);
                  return (
                    <button
                      key={tag._id}
                      type="button"
                      onClick={() => toggleTag(tag._id)}
                      aria-pressed={active}
                      className={`rounded-full border px-2.5 py-1 font-label text-[11px] uppercase tracking-widest transition-colors ${
                        active ? "border-accent bg-accent/15 text-accent" : "border-accent/20 text-mono-500 hover:border-accent/50"
                      }`}
                    >
                      #{tag.name}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 gap-3 border-t border-accent/10 bg-surface-base/35 px-5 py-4 sm:px-6">
            <button type="button" onClick={dismiss} className="flex-1 rounded-lg border border-accent/20 py-2.5 font-body font-semibold leading-tight text-sm transition-colors hover:border-accent">
              Cancelar
            </button>
            <button type="submit" disabled={saving} className="flex-1 rounded-lg border border-accent/35 bg-accent/20 py-2.5 font-body font-semibold leading-tight text-sm text-ink transition-colors hover:bg-accent/30 disabled:opacity-50">
              {saving ? "Guardando…" : "Guardar"}
            </button>
          </div>
        </form>
      </CueDialog>
    </>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="font-label text-xs uppercase tracking-widest text-ink-dim">
        {label}
      </label>
      {children}
    </div>
  );
}

function RepeatRows({
  title,
  empty,
  addLabel,
  onAdd,
  rows,
  firstHeader = "Título",
  secondHeader = "URL embed",
}: {
  title: string;
  empty: string;
  addLabel: string;
  onAdd: () => void;
  rows: Array<{
    key: string;
    titleLabel: string;
    urlLabel: string;
    title: string;
    url: string;
    onTitle: (value: string) => void;
    onUrl: (value: string) => void;
    onRemove: () => void;
    removeLabel: string;
  }>;
  firstHeader?: string;
  secondHeader?: string;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="font-label text-xs uppercase tracking-widest text-ink-dim">{title}</p>
        <button type="button" onClick={onAdd} className="font-body font-semibold leading-tight text-xs text-accent transition-colors hover:text-accent/70">
          {addLabel}
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="font-body text-xs text-mono-600">{empty}</p>
      ) : (
        <div className="overflow-hidden rounded-lg border border-accent/15">
          <div className="grid grid-cols-[1fr_2fr_2rem] gap-3 border-b border-accent/10 bg-accent/5 px-3 py-1.5">
            <span className="font-label text-[10px] uppercase tracking-widest text-mono-500">{firstHeader}</span>
            <span className="font-label text-[10px] uppercase tracking-widest text-mono-500">{secondHeader}</span>
          </div>
          {rows.map((row, i) => (
            <div key={row.key} className={`group grid grid-cols-[1fr_2fr_2rem] items-center gap-3 px-3 py-2 transition-colors hover:bg-accent/5 ${i > 0 ? "border-t border-accent/10" : ""}`}>
              <input aria-label={row.titleLabel} className="min-w-0 bg-transparent font-body text-[16px] sm:text-sm placeholder:text-placeholder focus:outline-none" value={row.title} onChange={(e) => row.onTitle(e.target.value)} placeholder={firstHeader} />
              <input aria-label={row.urlLabel} className="min-w-0 bg-transparent font-body text-[16px] sm:text-sm placeholder:text-placeholder focus:outline-none" value={row.url} onChange={(e) => row.onUrl(e.target.value)} placeholder="https://…" />
              <button type="button" onClick={row.onRemove} aria-label={row.removeLabel} className="justify-self-center text-base leading-none text-mono-500 opacity-100 transition-colors hover:text-negative-fg sm:opacity-0 sm:transition-all sm:group-hover:opacity-100">
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PencilIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
  );
}
