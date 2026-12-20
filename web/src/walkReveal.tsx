import { useEffect, useLayoutEffect, useRef, useState } from "react";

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
export function WalkReveal({
  name,
  type,
  settling,
  onSettled,
  showType = true,
}: {
  name: string | null;
  type: string | null;
  settling: boolean;
  onSettled: () => void;
  showType?: boolean;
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

  if (!showType) return shown;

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
