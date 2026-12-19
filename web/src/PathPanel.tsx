import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent } from "react";
import { PATH_MAX_HOPS } from "../../shared/constants";
import { playbackProblemMessage } from "../../shared/playback";
import type { EntityType, PathKind, PathPayload, PathTrack, SearchHit } from "../../shared/types";
import { api } from "./api";
import { PlayToggle } from "./PlayToggle";
import { warmupYouTube } from "./PathPlayer";
import { pathRouteId } from "./pathRoute";
import { PATH_SOURCE, usePlayback, type Playable } from "./player";
import { usePref } from "./prefs";
import { SearchSuggest } from "./SearchSuggest";
import { LimitNote } from "./LimitNote";
import { DEFAULT_SHOW, SHOW_PREF, parseShow, serializeShow, showLimited } from "./showGraph";
import { Ellipsis } from "./ellipsis";
import { OverflowInput, useOverflowTitle } from "./tooltip";
import { ScrollList, Thumb } from "./ui";

const SLOT_LABELS = ["A", "B"];

export function PathPanel({
  stops,
  focused,
  kind,
  payload,
  error,
  loading,
  onFocus,
  onPick,
  onClear,
  onKind,
  onRegenerate,
  onWander,
  onCancelWalk,
  onOpen,
}: {
  stops: Array<SearchHit | null>;
  focused: number;
  kind: PathKind;
  payload: PathPayload | null;
  error: string | null;
  loading: boolean;
  onFocus: (index: number) => void;
  onPick: (hit: SearchHit, index: number) => void;
  onClear: (index: number) => void;
  onKind: (kind: PathKind) => void;
  onRegenerate: () => void;
  onWander: () => Promise<void>;
  onCancelWalk: () => void;
  onOpen: (type: EntityType, id: number) => void;
}) {
  const [queries, setQueries] = useState(["", ""]);
  const [active, setActive] = useState<number | null>(null);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [spin, setSpin] = useState(0);
  const [walking, setWalking] = useState(false);
  const [walkPhase, setWalkPhase] = useState<"idle" | "load" | "settle">("idle");
  const walkGen = useRef(0);
  const [walkNote, setWalkNote] = useState<string | null>(null);
  const [hitSlot, setHitSlot] = useState<number | null>(null);
  const [searchedQuery, setSearchedQuery] = useState<string | null>(null);
  const inputs = useRef<Array<HTMLInputElement | null>>([]);
  const ready = stops.every((stop) => stop != null);
  const startKey = stops[0] ? `${stops[0].type}:${stops[0].id}` : "";
  const endKey = stops[1] ? `${stops[1].type}:${stops[1].id}` : "";
  const [show] = usePref(SHOW_PREF, DEFAULT_SHOW, parseShow, serializeShow);
  const empty = emptyCopy(stops, payload, error, loading, showLimited(show));
  const rows = payload?.rows ?? [];
  const tracks = payload?.tracks ?? [];
  const thumbs = new Map(rows.filter((row) => row.type === "release").map((row) => [row.id, row.thumbUrl]));
  const items = useMemo<Playable[]>(() => {
    const routeId = payload ? pathRouteId(payload.nodes) : "";
    return (payload?.tracks ?? []).map((track) => ({
      key: `${track.hopIndex}:${track.releaseId}:${track.title}`,
      title: track.title,
      artists: track.artistName?.trim() ? [{ id: track.artistId, name: track.artistName }] : [],
      releaseId: track.releaseId,
      releaseName: track.releaseName,
      meta: [track.position, track.duration].filter(Boolean).join(" · ") || null,
      videoSrc: track.videoSrc,
      searchQuery: track.searchQuery,
      hopIndex: track.hopIndex,
      routeId,
    }));
  }, [payload]);
  const playback = usePlayback(PATH_SOURCE, items);
  const { session, resolving, failed, playAt } = playback;

  useEffect(() => {
    if (stops[focused] == null) setActive(focused);
  }, [focused, stops]);

  useEffect(() => {
    setWalkNote(null);
  }, [startKey, endKey]);

  useLayoutEffect(() => {
    if (active == null) return;
    inputs.current[active]?.focus();
  }, [active, stops]);

  useEffect(() => {
    if (active == null) return;
    const query = queries[active]?.trim() ?? "";
    if (query.length < 1) {
      setHits([]);
      setHitSlot(active);
      setSearchedQuery(null);
      return;
    }
    let cancelled = false;
    const slot = active;
    const handle = setTimeout(() => {
      api
        .search(query)
        .then((next) => {
          if (cancelled) return;
          setHits(next);
          setHitSlot(slot);
          setSearchedQuery(query);
        })
        .catch(() => {
          if (cancelled) return;
          setHits([]);
          setHitSlot(slot);
          setSearchedQuery(null);
        });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [active, queries]);

  useEffect(() => {
    if (tracks.length > 0) warmupYouTube();
  }, [tracks.length]);

  function focusSlot(index: number) {
    onFocus(index);
    setActive(index);
  }

  function pick(hit: SearchHit, index: number) {
    onPick(hit, index);
    setQueries((current) => current.map((item, slot) => (slot === index ? "" : item)));
    setHits([]);
    setHitSlot(null);
    setSearchedQuery(null);
    setActive(null);
  }

  function finishWalk() {
    setWalking(false);
    setWalkPhase("idle");
    setQueries((current) => current.map((item, slot) => (slot === 1 ? "" : item)));
    setHits([]);
    setHitSlot(null);
    setSearchedQuery(null);
    setActive((current) => (current === 1 ? null : current));
  }

  function wander() {
    if (!stops[0] || walking) return;
    const gen = ++walkGen.current;
    setWalking(true);
    setWalkPhase("load");
    setWalkNote(null);
    setActive((current) => (current === 1 ? null : current));
    onWander()
      .then(() => {
        if (walkGen.current !== gen) return;
        setWalkPhase("settle");
      })
      .catch((reason: unknown) => {
        if (walkGen.current !== gen || reason === "cancelled") return;
        setWalking(false);
        setWalkPhase("idle");
        setWalkNote(walkNoteFor(reason));
      });
  }

  function cancelWalk() {
    walkGen.current += 1;
    onCancelWalk();
    setWalking(false);
    setWalkPhase("idle");
  }

  function leaveSlot(index: number, event: FocusEvent<HTMLInputElement>) {
    const next = event.relatedTarget;
    const slot = event.currentTarget.closest(".path-slot");
    if (next instanceof Node && slot?.contains(next)) return;
    setQueries((current) => current.map((item, slot) => (slot === index ? "" : item)));
    setHits([]);
    setHitSlot(null);
    setSearchedQuery(null);
    setActive((current) => (current === index ? null : current));
  }

  return (
    <>
      <p className="mode-lead"><strong>Find the path</strong> between two artists, labels, or releases and the music that connects them</p>
      <div className="path-stops">
        {stops.map((stop, index) => {
          const label = SLOT_LABELS[index] ?? String(index + 1);
          const walkingB = index === 1 && walkPhase !== "idle";
          const searching = !walkingB && (active === index || stop == null);
          const typed = (queries[index]?.trim() ?? "").length > 0;
          const open = !walkingB && active === index && hitSlot === index && searchedQuery != null && typed;
          return (
            <div
              key={label}
              className={`path-slot${stop && !walkingB ? ` ${stop.type}` : ""}${open ? " open" : ""}`}
              aria-busy={walkingB || undefined}
              onClick={(event) => {
                const target = event.target;
                if (target instanceof Element && target.closest("button, input")) return;
                focusSlot(index);
              }}
            >
              <span className="path-slot-label">{label}</span>
              <div className="path-slot-body">
                {walkingB ? (
                  <div className={`path-slot-chosen${walkPhase === "load" ? " path-slot-walking" : ""}`}>
                    <div className="path-slot-value path-slot-scramble" aria-hidden="true">
                      <WalkReveal
                        name={walkPhase === "settle" ? stops[1]?.name || "…" : null}
                        type={walkPhase === "settle" ? stops[1]?.type ?? null : null}
                        settling={walkPhase === "settle" && Boolean(stops[1]?.name)}
                        onSettled={finishWalk}
                      />
                    </div>
                    {walkPhase === "load" ? (
                      <button
                        type="button"
                        className="path-slot-clear"
                        aria-label="Cancel random walk"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={(event) => {
                          event.stopPropagation();
                          cancelWalk();
                        }}
                      >
                        ×
                      </button>
                    ) : stop ? (
                      <button
                        type="button"
                        className="path-slot-clear"
                        aria-label={`Clear ${label}`}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={(event) => {
                          event.stopPropagation();
                          walkGen.current += 1;
                          setWalking(false);
                          setWalkPhase("idle");
                          onClear(index);
                          setQueries((current) => current.map((item, slot) => (slot === index ? "" : item)));
                          setHits([]);
                          setHitSlot(null);
                          setSearchedQuery(null);
                          setActive(index);
                        }}
                      >
                        ×
                      </button>
                    ) : null}
                  </div>
                ) : searching ? (
                  <OverflowInput
                    inputRef={(node) => {
                      inputs.current[index] = node;
                    }}
                    className="path-slot-input"
                    tip={(queries[index] ?? "") || "Search artists, labels, or releases"}
                    value={queries[index] ?? ""}
                    placeholder="Search artists, labels, or releases"
                    aria-label={`Search stop ${label}`}
                    aria-expanded={open}
                    aria-autocomplete="list"
                    autoComplete="off"
                    spellCheck={false}
                    onFocus={() => focusSlot(index)}
                    onBlur={(event) => leaveSlot(index, event)}
                    onChange={(event) => {
                      const value = event.target.value;
                      setQueries((current) => current.map((item, slot) => (slot === index ? value : item)));
                      if (value.trim().length < 1) {
                        setHits([]);
                        setHitSlot(index);
                        setSearchedQuery(null);
                      }
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.currentTarget.blur();
                        return;
                      }
                      if (event.key === "Enter" && open && hits[0]) {
                        event.preventDefault();
                        pick(hits[0], index);
                      }
                    }}
                  />
                ) : stop ? (
                  <div className="path-slot-chosen">
                    <button type="button" className="path-slot-value" onClick={() => focusSlot(index)}>
                      <StopName name={stop.name || "…"} />
                      <small>{stop.type}</small>
                    </button>
                    <button
                      type="button"
                      className="path-slot-clear"
                      aria-label={`Clear ${label}`}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={(event) => {
                        event.stopPropagation();
                        onClear(index);
                        setQueries((current) => current.map((item, slot) => (slot === index ? "" : item)));
                        setHits([]);
                        setHitSlot(null);
                        setSearchedQuery(null);
                        setActive(index);
                      }}
                    >
                      ×
                    </button>
                  </div>
                ) : null}
              </div>
              {index === 1 && (
                <button
                  type="button"
                  className="path-slot-walk"
                  aria-label="Random walk from A"
                  title={walking ? "Walking…" : stops[0] ? "Random walk from A" : "Pick a start first"}
                  aria-busy={walking}
                  disabled={!stops[0] || walking}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={(event) => {
                    event.stopPropagation();
                    wander();
                  }}
                >
                  <ShuffleIcon />
                </button>
              )}
              {open && <SearchSuggest hits={hits} onPick={(hit) => pick(hit, index)} />}
            </div>
          );
        })}
      </div>
      {walkNote && <p className="error path-walk-note">{walkNote}</p>}
      <div className="toggle path-kind" role="tablist" aria-label="Path kind">
        <button type="button" role="tab" aria-selected={kind === "shortest"} onClick={() => onKind("shortest")}>
          Shortest
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={kind === "random"}
          aria-label={kind === "random" ? "Regenerate Random-ish" : undefined}
          onClick={() => {
            if (kind === "random") {
              setSpin((value) => value + 1);
              onRegenerate();
              return;
            }
            onKind("random");
          }}
        >
          Random-ish
          {kind === "random" && <RegenIcon spin={spin} />}
        </button>
        {ready && payload?.hops != null && <span className="path-hops">{hopText(payload)}</span>}
      </div>
      {ready && (
        <>
          <hr className="path-rule" />
          <section className="path-playlist">
            {!empty && (
              <h2>{stops[0] && stops[1] ? `Playlist from ${stops[0].name || "…"} to ${stops[1].name || "…"}` : "Playlist"}</h2>
            )}
            {empty ? (
              <div className={`path-empty${empty.tone === "plain" ? "" : " loading-note"}`}>
                <p>
                  {empty.title}
                  {empty.tone === "loading" ? <Ellipsis /> : null}
                </p>
                {empty.limit && <LimitNote />}
              </div>
            ) : tracks.length === 0 ? (
              <div className="path-empty">
                <p>No releases on this path</p>
              </div>
            ) : (
              <ScrollList count={tracks.length}>
                <ul className="rows">
                  {tracks.map((track, index) => (
                    <PlaylistRow
                      key={`${track.hopIndex}:${track.releaseId}:${track.title}`}
                      track={track}
                      thumbUrl={thumbs.get(track.releaseId) ?? null}
                      active={session != null && items[index]?.key === session.trackKey}
                      paused={session != null && items[index]?.key === session.trackKey ? session.paused : true}
                      busy={resolving === items[index]?.key}
                      missing={items[index] != null && failed.includes(items[index].key)}
                      onOpen={onOpen}
                      onToggle={() => void playAt(index)}
                    />
                  ))}
                </ul>
              </ScrollList>
            )}
          </section>
        </>
      )}
    </>
  );
}

function hopText(payload: PathPayload): string {
  const count = payload.hops === 1 ? "1 hop" : `${payload.hops} hops`;
  if (payload.unchanged && payload.fallback === "shortest") return `${count} · only route`;
  if (payload.unchanged) return `${count} · same route`;
  if (payload.fallback === "shortest") return `${count} · shortest`;
  return count;
}

const WALK_TYPES = ["artist", "label", "release"] as const;
const WALK_LOWER = "abcdefghijklmnopqrstuvwxyz";
const WALK_UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const WALK_DIGITS = "0123456789";
const WALK_MARKS = ".'-&";

function pickGlyph(chars: string): string {
  return chars[Math.floor(Math.random() * chars.length)] ?? "x";
}

function randomGlyph(prev: string, index: number, length: number, allowSpace: boolean): string {
  const canSpace = allowSpace && index > 0 && index < length - 1 && prev !== " ";
  const roll = Math.random();
  if (canSpace && roll < 0.1) return " ";
  if (roll < 0.16) return pickGlyph(WALK_DIGITS);
  if (roll < 0.2 && index > 0 && index < length - 1) return pickGlyph(WALK_MARKS);
  if (roll < 0.38) return pickGlyph(WALK_UPPER);
  return pickGlyph(WALK_LOWER);
}

function randomGlyphs(length: number, shape?: string): string {
  let out = "";
  for (let i = 0; i < length; i += 1) {
    if (shape?.[i] === " ") {
      out += " ";
      continue;
    }
    out += randomGlyph(out[i - 1] ?? "", i, length, shape == null);
  }
  return out;
}

function unlockedGlyphs(name: string, locked: number, noise: string): string {
  let out = "";
  for (let i = locked; i < name.length; i += 1) {
    if (name[i] === " ") {
      out += " ";
      continue;
    }
    const glyph = noise[i];
    out += glyph && glyph !== " " ? glyph : pickGlyph(WALK_LOWER);
  }
  return out;
}

function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduce(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  return reduce;
}

/** Random letters while the walk is in flight, then the real name locks in from the left. */
function WalkReveal({
  name,
  type,
  settling,
  onSettled,
}: {
  name: string | null;
  type: string | null;
  settling: boolean;
  onSettled: () => void;
}) {
  const reduce = useReducedMotion();
  const [tick, setTick] = useState(0);
  const [noise, setNoise] = useState(() => randomGlyphs(12));
  const [locked, setLocked] = useState(0);
  const settled = useRef(onSettled);
  settled.current = onSettled;
  const target = settling && name ? name : null;

  useLayoutEffect(() => {
    if (reduce) return;
    setLocked(0);
    setNoise(randomGlyphs(target ? target.length : 12, target ?? undefined));
  }, [reduce, target]);

  useEffect(() => {
    if (reduce) return;
    const length = target ? target.length : 12;
    const shape = target ?? undefined;
    const id = window.setInterval(() => {
      setTick((value) => value + 1);
      setNoise(randomGlyphs(length, shape));
    }, 42);
    return () => window.clearInterval(id);
  }, [reduce, target]);

  useEffect(() => {
    if (!target) {
      setLocked(0);
      return;
    }
    if (reduce || target.length === 0) {
      settled.current();
      return;
    }
    const step = Math.max(1, Math.ceil(target.length / 14));
    const id = window.setInterval(() => {
      setLocked((current) => Math.min(target.length, current + step));
    }, 32);
    return () => window.clearInterval(id);
  }, [target, reduce]);

  useEffect(() => {
    if (!target || reduce) return;
    if (locked >= target.length) settled.current();
  }, [target, locked, reduce]);

  const shown = reduce
    ? target ?? "…"
    : target
      ? `${target.slice(0, locked)}${unlockedGlyphs(target, locked, noise)}`
      : noise;
  const typeText = target && type ? type : reduce ? "…" : WALK_TYPES[Math.floor(tick / 8) % WALK_TYPES.length];

  return (
    <>
      <strong>
        {target ? <span className="path-slot-sizer">{target}</span> : null}
        <span className={target ? "path-slot-live" : undefined}>{shown}</span>
      </strong>
      <small>
        {target && type ? <span className="path-slot-sizer">{type}</span> : null}
        <span className={target && type ? "path-slot-live" : undefined}>{typeText}</span>
      </small>
    </>
  );
}

function walkNoteFor(reason: unknown): string {
  const code = typeof reason === "string" ? reason : "";
  if (code === "no_walk") return "Couldn't find a random walk from here";
  if (code === "timeout") return "The random walk timed out";
  return "The random walk failed";
}

function ShuffleIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="m18 14 4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="m18 2 4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M2 6h1.972a4 4 0 0 1 3.6 2.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function RegenIcon({ spin }: { spin: number }) {
  return (
    <svg
      key={spin}
      className={`path-regen-icon${spin > 0 ? " spin" : ""}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M3 3v5h5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M16 16h5v5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function StopName({ name }: { name: string }) {
  const tip = useOverflowTitle<HTMLElement>(name);
  return (
    <strong ref={tip.ref} title={tip.title}>
      {name}
    </strong>
  );
}

function PlaylistRow({
  track,
  thumbUrl,
  active,
  paused,
  busy,
  missing,
  onOpen,
  onToggle,
}: {
  track: PathTrack;
  thumbUrl: string | null;
  active: boolean;
  paused: boolean;
  busy: boolean;
  missing: boolean;
  onOpen: (type: EntityType, id: number) => void;
  onToggle: () => void;
}) {
  const showPause = active && !paused;
  const meta = [track.position, track.duration].filter(Boolean).join(" · ");
  return (
    <li
      className="playlist-row"
      onClick={() => {
        if (!busy) onToggle();
      }}
    >
      <PlayToggle
        paused={!showPause}
        busy={busy}
        error={missing && !active ? playbackProblemMessage("release", "no_video") : null}
        onToggle={onToggle}
      />
      <Thumb url={thumbUrl} name={track.releaseName} type="release" id={track.releaseId} />
      <span className="playlist-copy">
        <strong>
          {track.artistId != null && track.artistName ? (
            <button
              type="button"
              className="playlist-artist"
              onClick={(event) => {
                event.stopPropagation();
                onOpen("artist", track.artistId!);
              }}
            >
              <span className="text-button">{track.artistName}</span>
            </button>
          ) : (
            track.artistName
          )}
          {track.artistName ? " – " : ""}
          {track.title}
        </strong>
        <small>
          {track.releaseName && (
            <button
              type="button"
              className="playlist-release"
              onClick={(event) => {
                event.stopPropagation();
                onOpen("release", track.releaseId);
              }}
            >
              <span className="text-button">{track.releaseName}</span>
            </button>
          )}
          {track.releaseName && meta ? " · " : ""}
          {meta}
        </small>
      </span>
    </li>
  );
}

function emptyCopy(
  stops: Array<SearchHit | null>,
  payload: PathPayload | null,
  error: string | null,
  loading: boolean,
  limited: boolean,
): { title: string; limit?: boolean; tone: "plain" | "loading" | "error" } | null {
  const problem = pathProblemTitle(error);
  if (problem) return { title: problem, tone: "error" };
  if (stops.some((stop) => stop == null)) return { title: "Pick two entities to find a path from A to B", tone: "plain" };
  if (loading) return { title: "Searching the catalog", tone: "loading" };
  if (payload && (payload.shortestHops == null || payload.nodes.length === 0)) {
    return {
      title: `No path found within ${payload.limit ?? PATH_MAX_HOPS} hops`,
      limit: limited,
      tone: "error",
    };
  }
  return null;
}

export function pathProblemTitle(error: string | null): string | null {
  if (error === "same_artist") return "That artist is already the other stop";
  if (error === "same_label") return "That label is already the other stop";
  if (error === "same_release") return "That release is already the other stop";
  if (error === "timeout") return "The path search timed out";
  if (error) return "The path search failed";
  return null;
}
