"use client";

// «Ver tonos» (Frank chose it on 2026-12-27 over folding this into the key button): the keys a song was
// played in with how many times each, and when the leads of this service led it, in which key and with
// whom. A tap on a key puts it on the song and the sheet stays, so two can be compared; the row's own key
// button keeps every other key. What is known and what is not is counted on the server (`songKeyHistory.ts`),
// which also holds the words the three apps share.

import Button from "@/app/components/ui/Button";
import CueDialog from "@/app/components/ui/CueDialog";
import { CheckIcon, ExternalLinkIcon } from "@/app/components/ui/icons";
import { formatKey } from "@/app/utils/formatKey";
import { SHEET_TITLE } from "@/app/utils/homeHero";
import { sameKey } from "@/app/utils/transpose";
import { songKeyHistoryCopy as copy, type LedPlay, type LedPlays, type SongKeyHistory } from "@/app/utils/songKeyHistory";

export interface KeysSong { title: string; author: string; key: string | null; play_key: string | null }

interface Props {
  open: boolean;
  song: KeysSong | null;
  history: SongKeyHistory | null;
  onPick: (key: string) => void;
  onClose: () => void;
}

const Key = ({ children }: { children: string }) => <span className="font-semibold text-key-fg">{formatKey(children)}</span>;

function Led({ led }: { led: LedPlays }) {
  return (
    <>
      <ul className="mt-2 space-y-1.5">
        {led.plays.map((p: LedPlay, i) => (
          <li key={i} className="flex items-baseline gap-3 font-body text-[15px] leading-snug text-ink">
            <span className="w-9 shrink-0 font-label text-base font-semibold text-key-fg">{p.key ? formatKey(p.key) : "—"}</span>
            <span className="min-w-0">{copy.play(p)}</span>
          </li>
        ))}
      </ul>
      {led.more > 0 && <p className="mt-1.5 pl-12 font-body text-sm text-ink-muted">{copy.more(led.more)}</p>}
    </>
  );
}

export default function SongKeysSheet({ open, song, history, onPick, onClose }: Props) {
  const most = Math.max(1, ...(history?.keys.map((k) => k.count) ?? []));
  const foot = history && copy.foot(history);
  const unkeyed = history && copy.unkeyed(history);
  // A library song may have no key at all, whatever the type says.
  const playKey = song?.play_key ?? "";
  const apart = history?.apart ? copy.apart(history.apart.name) : null;
  return (
    <CueDialog open={open} mode="sheet" size="md" title={song?.title ?? "Tonos"} label={song ? `Tonos de ${song.title}` : "Tonos"} onDismiss={onClose}>
      {song && history && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 pb-5 pt-4">
            <p className="font-body text-[15px] text-ink-muted">
              {song.author}{song.author && song.key && " · "}{song.key && <>original <Key>{song.key}</Key></>}
            </p>

            <section>
              <h3 className={SHEET_TITLE}>{copy.title(history)}</h3>
              {history.keys.length > 0 && (
                // One panel of rows; the chosen one's ring covers the hairline above it.
                <ul className="mt-2.5 rounded-2xl bg-surface-raised ring-1 ring-ink/[0.08]" aria-label={`Tonos de ${song.title}`}>
                  {history.keys.map((k, i) => {
                    const chosen = sameKey(k.key, playKey);
                    const tag = copy.tag(k.run, sameKey(k.key, song.key ?? ""));
                    return (
                      <li key={k.key} className={i > 0 ? "-mt-px" : ""}>
                        <button
                          type="button"
                          aria-pressed={chosen}
                          aria-label={[formatKey(k.key), copy.times(k.count), tag].filter(Boolean).join(", ")}
                          onClick={() => { if (!chosen) onPick(k.key); }}
                          className={`press-wide flex min-h-[52px] w-full items-center gap-3 px-4 text-left transition-colors duration-fast ${chosen
                            ? "relative rounded-2xl border border-accent"
                            : `border border-transparent ${i > 0 && !sameKey(history.keys[i - 1].key, playKey) ? "border-t-ink/[0.10]" : ""}`}`}
                        >
                          <span className="w-9 shrink-0 font-label text-xl font-semibold text-key-fg">{formatKey(k.key)}</span>
                          {/* Decoration: the number beside it says the same. */}
                          <span aria-hidden="true" className="h-1.5 min-w-0 max-w-[8.5rem] flex-1 overflow-hidden rounded-full bg-ink/[0.10]">
                            <span className="block h-full rounded-full bg-ink-dim" style={{ width: `${Math.round((100 * k.count) / most)}%` }} />
                          </span>
                          <span className="w-6 shrink-0 text-right font-body text-[15px] font-semibold tabular-nums text-ink">{k.count}</span>
                          <span className="min-w-[5.75rem] flex-1 font-body text-sm text-ink-muted">{tag}</span>
                          <span aria-hidden="true" className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${chosen ? "bg-brand text-on-brand" : "border border-ink/[0.28]"}`}>
                            {chosen && <CheckIcon size={14} />}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {unkeyed && <p className="mt-2 font-body text-sm text-ink-muted">{unkeyed}</p>}
            </section>

            <section>
              <h3 className={SHEET_TITLE}>{copy.mine[0]} <span className="text-positive-strong">{copy.mine[1]}</span></h3>
              {history.mine.plays.length > 0
                ? <Led led={history.mine} />
                : <p className="mt-2 font-body text-[15px] leading-snug text-ink">{copy.notMine(history)}</p>}
            </section>

            {history.partners.map((p, i) => (
              <section key={i}>
                <h3 className={SHEET_TITLE}>{copy.partner(p.name)}</h3>
                <Led led={p} />
              </section>
            ))}

            {history.apart && apart && (
              <p className="rounded-2xl bg-surface-raised px-4 py-3 ring-1 ring-ink/[0.08] font-body text-[15px] leading-snug text-ink">
                {apart[0]}<Key>{history.apart.mine}</Key>{apart[1]}<Key>{history.apart.theirs}</Key>{apart[2]}
              </p>
            )}

            {foot && <p className="font-body text-sm leading-snug text-ink-muted">{foot}</p>}

            {/* Another tab: this page holds a setlist that may not be saved. */}
            {history.slug && (
              <a
                href={`/posts/${history.slug}#historial`}
                target="_blank"
                rel="noopener"
                className="inline-flex min-h-[44px] items-center gap-2 font-body text-[15px] font-semibold text-accent"
              >
                {copy.openPlays} <ExternalLinkIcon size={16} />
              </a>
            )}
          </div>
          <div data-screen-foot="" className="flex justify-end border-t border-surface-accent-faint px-5 py-3">
            <Button variant="primary" onClick={onClose}>{copy.done}</Button>
          </div>
        </div>
      )}
    </CueDialog>
  );
}
