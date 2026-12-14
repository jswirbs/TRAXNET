// Graph units, origin at the node center.
export type HitPart =
  | { kind: "circle"; r: number }
  | { kind: "rect"; x: number; y: number; w: number; h: number };

export type NodeHit = {
  /** Circle radius, or the square's half-side. */
  half: number;
  /** A square once the picture has corners. A circle while it is still round. */
  square: boolean;
  /** Disc that stays under the picture so a small node is easy to point at. */
  floor: number;
  /** Play and expand strips. Present only while this node is already hovered. */
  buttons: { gap: number; size: number; expand: boolean } | null;
};

// The body, then the strips that reach the buttons. The floor disc is included
// only when it is the whole body, so a clip path does not stack it on the square.
export function hitParts(hit: NodeHit, floor: boolean): HitPart[] {
  const parts: HitPart[] = [];
  if (hit.square) parts.push({ kind: "rect", x: -hit.half, y: -hit.half, w: hit.half * 2, h: hit.half * 2 });
  else parts.push({ kind: "circle", r: Math.max(hit.half, hit.floor) });
  if (floor && hit.square && hit.floor > 0) parts.push({ kind: "circle", r: hit.floor });
  const buttons = hit.buttons;
  if (buttons) {
    const { gap, size, expand } = buttons;
    parts.push({ kind: "rect", x: -hit.half - gap - size, y: -size / 2, w: gap + size, h: size });
    if (expand) parts.push({ kind: "rect", x: -size / 2, y: hit.half, w: size, h: gap + size });
  }
  return parts;
}

export function hitContains(dx: number, dy: number, hit: NodeHit): boolean {
  return hitParts(hit, true).some((part) => partContains(dx, dy, part));
}

function partContains(dx: number, dy: number, part: HitPart): boolean {
  if (part.kind === "circle") return dx * dx + dy * dy <= part.r * part.r;
  return dx >= part.x && dx <= part.x + part.w && dy >= part.y && dy <= part.y + part.h;
}
