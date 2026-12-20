/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { forceCenter, forceCollide, forceLink, forceManyBody, forceRadial, forceSimulation } from "d3-force";
import type { EntityType, GraphLink, GraphLinkKind, GraphNode } from "../../shared/types";
import type { RingBody, RingLink } from "./rings";

// GraphView's force-graph import reads window while the module loads.
const g = globalThis as typeof globalThis & { window: Window; document: Document };
function element(): unknown {
  const el = new Proxy({} as Record<PropertyKey, unknown>, {
    get(target, prop) {
      if (prop === "style") return new Proxy({}, { get: () => "", set: () => true });
      if (prop in target) return target[prop];
      return () => element();
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    },
  });
  return el;
}
function mediaQuery(matches: boolean): MediaQueryList {
  return {
    matches,
    media: "",
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() {
      return false;
    },
  };
}
g.window = {
  innerWidth: 1024,
  innerHeight: 768,
  devicePixelRatio: 1,
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => mediaQuery(false),
  getComputedStyle: () => new Proxy({}, { get: () => "" }),
} as unknown as Window & typeof globalThis;
g.document = {
  createElement: element,
  createElementNS: element,
  createTextNode: element,
  head: element(),
  body: element(),
  documentElement: element(),
  getElementsByTagName: () => [element()],
  querySelector: () => null,
} as unknown as Document;
const { adoptGraph, releaseHolds } = await import("./GraphView");
const { ringRadii, ringRadius } = await import("./rings");

function entity(type: EntityType, id: number, name: string, seed = false): GraphNode {
  return { id: `${type}:${id}`, entityType: type, discogsId: id, name, seed };
}

function edge(source: GraphNode, target: GraphNode, kind: GraphLinkKind): GraphLink {
  return { source: source.id, target: target.id, kind };
}

function dist(a: { x?: number; y?: number }, b: { x?: number; y?: number }): number {
  return Math.hypot((a.x ?? 0) - (b.x ?? 0), (a.y ?? 0) - (b.y ?? 0));
}

test("expanding seats newcomers beside the dragged node and a reheat leaves that node there", () => {
  const seed = entity("artist", 1, "Aurora", true);
  const release = entity("release", 2, "Bushwick");
  const cache = new Map();
  const first = adoptGraph(
    { nodes: [seed, release], links: [edge(seed, release, "PRIMARY_ON")] },
    cache,
    "proximity",
    true,
  );
  assert.equal(first.keepPlaces, false);
  const dragged = first.nodes.find((node) => node.id === release.id);
  const pinned = first.nodes.find((node) => node.id === seed.id);
  if (!dragged || !pinned) throw new Error("missing node");
  dragged.x = 400;
  dragged.y = 40;
  delete dragged.fx;
  delete dragged.fy;
  delete dragged.hold;

  const label = entity("label", 9, "Mutual");
  const artist = entity("artist", 8, "Guest");
  const second = adoptGraph(
    {
      nodes: [seed, release, label, artist],
      links: [
        edge(seed, release, "PRIMARY_ON"),
        edge(label, release, "ISSUED"),
        edge(artist, release, "PRIMARY_ON"),
        edge(artist, seed, "PRIMARY_ON"),
      ],
    },
    cache,
    "proximity",
    false,
    undefined,
    false,
    release.id,
  );
  assert.equal(second.keepPlaces, true);
  assert.equal(dragged.x, 400);
  assert.equal(dragged.y, 40);
  assert.equal(dragged.hold, true);
  assert.equal(dragged.fx, 400);
  assert.equal(pinned.x, 0);
  assert.equal(pinned.y, 0);

  const addedLabel = second.nodes.find((node) => node.id === label.id);
  const addedArtist = second.nodes.find((node) => node.id === artist.id);
  if (!addedLabel || !addedArtist) throw new Error("missing newcomer");
  assert.ok(dist(addedLabel, dragged) < 80, "label missed the expanded release");
  assert.ok(dist(addedArtist, dragged) < 140, "guest missed the expanded release");
  assert.ok(dist(addedLabel, dragged) < dist(addedLabel, pinned), "label joined the seed");
  assert.ok(dist(addedArtist, dragged) < dist(addedArtist, pinned), "guest joined the seed");

  const simulation = forceSimulation(second.nodes)
    .force(
      "link",
      forceLink(second.links)
        .id((node) => (node as { id: string }).id)
        .distance((link) => (link.kind === "ISSUED" ? 42 : 120))
        .strength((link) => (link.kind === "ISSUED" ? 0.5 : 0.05)),
    )
    .force("charge", forceManyBody().strength(-12))
    .force("center", forceCenter(0, 0).strength(0))
    .force("collide", forceCollide(14))
    .alpha(1)
    .alphaDecay(0.032)
    .stop();
  for (let tick = 0; tick < 68; tick++) simulation.tick();

  assert.equal(dragged.x, 400);
  assert.equal(dragged.y, 40);
  assert.ok(dist(addedLabel, dragged) < dist(addedLabel, pinned), "reheat walked the label back to the seed");
  assert.ok(dist(addedArtist, dragged) < dist(addedArtist, pinned), "reheat walked the guest back to the seed");
  releaseHolds(second.nodes);
  assert.equal(dragged.hold, undefined);
  assert.equal(dragged.fx, undefined);
  assert.equal(dragged.x, 400);
  assert.equal(dragged.y, 40);
  assert.equal(pinned.fx, 0);
  assert.equal(pinned.fy, 0);
});

test("a dragged seed stays where it was dropped when it is expanded", () => {
  const seed = entity("artist", 1, "Aurora", true);
  const release = entity("release", 2, "Bushwick");
  const cache = new Map();
  const first = adoptGraph(
    { nodes: [seed, release], links: [edge(seed, release, "PRIMARY_ON")] },
    cache,
    "proximity",
    true,
  );
  const pinned = first.nodes.find((node) => node.id === seed.id);
  if (!pinned) throw new Error("missing seed");
  pinned.x = 250;
  pinned.y = -80;
  pinned.fx = 250;
  pinned.fy = -80;

  const label = entity("label", 9, "Mutual");
  const second = adoptGraph(
    {
      nodes: [seed, release, label],
      links: [edge(seed, release, "PRIMARY_ON"), edge(label, seed, "SUBLABEL_OF")],
    },
    cache,
    "proximity",
    false,
    undefined,
    false,
    seed.id,
  );
  assert.equal(pinned.x, 250);
  assert.equal(pinned.y, -80);
  const added = second.nodes.find((node) => node.id === label.id);
  if (!added) throw new Error("missing label");
  assert.ok(dist(added, pinned) < 100, "newcomer missed the dragged seed");
  assert.ok(dist(added, { x: 0, y: 0 }) > dist(added, pinned), "newcomer sat on the original seed point");
});

test("engine stop does not unpin a node that is still being dragged", () => {
  const dragging = {
    id: "release:1",
    hold: true,
    x: 10,
    y: 20,
    fx: 12,
    fy: 22,
    __initialDragPos: { x: 10, y: 20 },
  };
  releaseHolds([dragging as never]);
  assert.equal(dragging.fx, 12);
  assert.equal(dragging.hold, true);
  delete (dragging as { __initialDragPos?: unknown }).__initialDragPos;
  releaseHolds([dragging as never]);
  assert.equal(dragging.fx, undefined);
  assert.equal(dragging.hold, undefined);
  assert.equal(dragging.x, 10);
  assert.equal(dragging.y, 20);
});

test("a node already on screen stays put when it becomes a seed", () => {
  const seed = entity("artist", 1, "Aurora", true);
  const release = entity("release", 2, "Bushwick");
  const cache = new Map();
  const first = adoptGraph(
    { nodes: [seed, release], links: [edge(seed, release, "PRIMARY_ON")] },
    cache,
    "proximity",
    true,
  );
  const dragged = first.nodes.find((node) => node.id === release.id);
  const pinned = first.nodes.find((node) => node.id === seed.id);
  if (!dragged || !pinned) throw new Error("missing node");
  dragged.x = 400;
  dragged.y = 40;
  delete dragged.fx;
  delete dragged.fy;
  delete dragged.hold;
  const kept = { x: dragged.x, y: dragged.y };
  const label = entity("label", 9, "Mutual");
  const promoted = { ...release, seed: true };
  const second = adoptGraph(
    {
      nodes: [seed, promoted, label],
      links: [edge(seed, release, "PRIMARY_ON"), edge(label, release, "ISSUED")],
    },
    cache,
    "proximity",
    false,
  );
  assert.equal(second.keepPlaces, true);
  assert.equal(dragged.x, kept.x);
  assert.equal(dragged.y, kept.y);
  assert.equal(dragged.fx, kept.x);
  assert.equal(dragged.seed, true);
  assert.equal(pinned.x, 0);
  assert.equal(pinned.y, 0);
  const added = second.nodes.find((node) => node.id === label.id);
  if (!added) throw new Error("missing label");
  assert.ok(dist(added, dragged) < 160, "new node missed the promoted seed");
  assert.ok(dist(added, dragged) < dist(added, pinned), "new node joined the original seed");
});

test("a seed that is not on screen yet sits past the current cloud", () => {
  const seed = entity("artist", 1, "Aurora", true);
  const release = entity("release", 2, "Bushwick");
  const cache = new Map();
  const first = adoptGraph(
    { nodes: [seed, release], links: [edge(seed, release, "PRIMARY_ON")] },
    cache,
    "proximity",
    true,
  );
  const pinned = first.nodes.find((node) => node.id === seed.id);
  const kept = first.nodes.find((node) => node.id === release.id);
  if (!pinned || !kept || kept.x == null || kept.y == null) throw new Error("missing node");
  const before = { x: kept.x, y: kept.y };
  let maxX = Math.max(pinned.x ?? 0, kept.x);
  const other = entity("artist", 3, "Other", true);
  const fresh = entity("release", 4, "Red Alert");
  const second = adoptGraph(
    {
      nodes: [seed, release, other, fresh],
      links: [edge(seed, release, "PRIMARY_ON"), edge(other, fresh, "PRIMARY_ON")],
    },
    cache,
    "proximity",
    false,
  );
  const addedSeed = second.nodes.find((node) => node.id === other.id);
  const addedRelease = second.nodes.find((node) => node.id === fresh.id);
  if (!addedSeed || !addedRelease) throw new Error("missing newcomer");
  const gap = (addedSeed.x ?? 0) - maxX;
  assert.ok(gap > 80 && gap < 200, `new seed sat ${gap} past the cloud`);
  assert.equal(kept.x, before.x);
  assert.equal(kept.y, before.y);
  assert.ok(dist(addedRelease, addedSeed) < 160, "new release missed its seed");
  assert.ok(dist(addedRelease, addedSeed) < dist(addedRelease, pinned), "new release joined the original seed");
});

test("a third seed sits in the open side of the pair already on screen", () => {
  const left = entity("artist", 1, "Aurora", true);
  const right = entity("artist", 2, "Boreal", true);
  const release = entity("release", 3, "Bushwick");
  const cache = new Map();
  const first = adoptGraph(
    {
      nodes: [left, right, release],
      links: [edge(left, release, "PRIMARY_ON"), edge(right, release, "PRIMARY_ON")],
    },
    cache,
    "proximity",
    true,
  );
  const a = first.nodes.find((node) => node.id === left.id);
  const b = first.nodes.find((node) => node.id === right.id);
  const kept = first.nodes.find((node) => node.id === release.id);
  if (!a || !b || !kept) throw new Error("missing node");
  a.x = -100;
  a.y = 0;
  a.fx = -100;
  a.fy = 0;
  b.x = 100;
  b.y = 0;
  b.fx = 100;
  b.fy = 0;
  kept.x = 0;
  kept.y = 0;
  delete kept.fx;
  delete kept.fy;
  delete kept.hold;

  const third = entity("label", 9, "Mutual", true);
  const second = adoptGraph(
    {
      nodes: [left, right, release, third],
      links: [edge(left, release, "PRIMARY_ON"), edge(right, release, "PRIMARY_ON")],
    },
    cache,
    "proximity",
    false,
  );
  const added = second.nodes.find((node) => node.id === third.id);
  if (!added) throw new Error("missing seed");
  assert.ok(Math.abs(added.x ?? 0) < 40, `third seed sat to the side at x ${added.x}`);
  assert.ok((added.y ?? 0) > 120, `third seed sat beside the pair at y ${added.y}`);
  const toLeft = dist(added, a);
  const toRight = dist(added, b);
  assert.ok(Math.abs(toLeft - toRight) < 30, "third seed was not centered under the pair");
  assert.ok(toLeft > 160 && toLeft < 240, `third seed was ${toLeft} from the pair`);
  assert.equal(kept.x, 0);
  assert.equal(kept.y, 0);
  assert.equal(a.x, -100);
  assert.equal(b.x, 100);
});

test("removing a seed leaves the nodes that remain where they were", () => {
  const seed = entity("artist", 1, "Aurora", true);
  const shared = entity("release", 2, "Bushwick");
  const other = entity("label", 9, "Mutual", true);
  const only = entity("release", 4, "Red Alert");
  const cache = new Map();
  const first = adoptGraph(
    {
      nodes: [seed, shared, other, only],
      links: [edge(seed, shared, "PRIMARY_ON"), edge(other, shared, "ISSUED"), edge(other, only, "ISSUED")],
    },
    cache,
    "proximity",
    true,
  );
  const pinned = first.nodes.find((node) => node.id === seed.id);
  const kept = first.nodes.find((node) => node.id === shared.id);
  const demoted = first.nodes.find((node) => node.id === other.id);
  if (!pinned || !kept || !demoted || pinned.x == null || kept.x == null || demoted.x == null) throw new Error("missing node");
  const before = {
    seed: { x: pinned.x, y: pinned.y },
    kept: { x: kept.x, y: kept.y },
    demoted: { x: demoted.x, y: demoted.y },
  };
  const second = adoptGraph(
    {
      nodes: [seed, shared, { ...other, seed: false }],
      links: [edge(seed, shared, "PRIMARY_ON"), edge(other, shared, "ISSUED")],
    },
    cache,
    "proximity",
    false,
  );
  assert.equal(second.keepPlaces, true);
  assert.equal(pinned.x, before.seed.x);
  assert.equal(pinned.y, before.seed.y);
  assert.equal(kept.x, before.kept.x);
  assert.equal(kept.y, before.kept.y);
  assert.equal(demoted.x, before.demoted.x);
  assert.equal(demoted.y, before.demoted.y);
  assert.equal(demoted.seed, false);
  assert.equal(pinned.fx, before.seed.x);
});

test("a fresh graph seats seeds in the same gaps as adding them in order", () => {
  const first = entity("artist", 1, "Aurora", true);
  const second = entity("artist", 2, "Boreal", true);
  const third = entity("label", 3, "Mutual", true);
  const graph = adoptGraph({ nodes: [first, second, third], links: [] }, new Map(), "proximity", true);
  const a = graph.nodes.find((node) => node.id === first.id);
  const b = graph.nodes.find((node) => node.id === second.id);
  const c = graph.nodes.find((node) => node.id === third.id);
  if (!a || !b || !c) throw new Error("missing seed");
  assert.ok(Math.abs((a.y ?? 0) - (b.y ?? 0)) < 1, "the first pair is not level");
  assert.ok((a.x ?? 0) < (b.x ?? 0), "the second seed is not to the right of the first");
  assert.ok((c.y ?? 0) > (a.y ?? 0) + 80, "the third seed did not take the open side");
  assert.ok(Math.abs((c.x ?? 0) - ((a.x ?? 0) + (b.x ?? 0)) / 2) < 5, "the third seed is not centered on the pair");
  for (const [left, right] of [
    [a, b],
    [a, c],
    [b, c],
  ] as const) {
    const span = dist(left, right);
    assert.ok(span > 180 && span < 220, `seeds sat ${span} apart`);
  }
});

test("a node that gains an edge to a new seed can move, and one that does not stays pinned", () => {
  const seed = entity("artist", 1, "Aurora", true);
  const touched = entity("release", 2, "Bushwick");
  const bystander = entity("release", 5, "Still");
  const cache = new Map();
  const first = adoptGraph(
    {
      nodes: [seed, touched, bystander],
      links: [edge(seed, touched, "PRIMARY_ON"), edge(seed, bystander, "PRIMARY_ON")],
    },
    cache,
    "proximity",
    true,
  );
  const joined = first.nodes.find((node) => node.id === touched.id);
  const still = first.nodes.find((node) => node.id === bystander.id);
  const pinned = first.nodes.find((node) => node.id === seed.id);
  if (!joined || !still || !pinned) throw new Error("missing node");
  joined.x = 220;
  joined.y = 30;
  still.x = -180;
  still.y = -20;
  delete joined.fx;
  delete joined.fy;
  delete joined.hold;
  delete still.fx;
  delete still.fy;
  delete still.hold;

  const label = entity("label", 9, "Mutual", true);
  const second = adoptGraph(
    {
      nodes: [seed, touched, bystander, label],
      links: [
        edge(seed, touched, "PRIMARY_ON"),
        edge(seed, bystander, "PRIMARY_ON"),
        edge(label, touched, "ISSUED"),
      ],
    },
    cache,
    "proximity",
    false,
  );
  assert.equal(second.keepPlaces, true);
  assert.equal(joined.hold, undefined);
  assert.equal(joined.fx, undefined);
  assert.equal(still.hold, true);
  assert.equal(still.fx, -180);
  assert.equal(still.fy, -20);
  assert.equal(pinned.fx, 0);
  const added = second.nodes.find((node) => node.id === label.id);
  if (!added) throw new Error("missing label");
  assert.equal(added.fx, added.x);

  const simulation = forceSimulation(second.nodes)
    .force(
      "link",
      forceLink(second.links)
        .id((node) => (node as { id: string }).id)
        .distance((link) => (link.kind === "ISSUED" ? 42 : 120))
        .strength((link) => (link.kind === "ISSUED" ? 0.5 : 0.05)),
    )
    .force("charge", forceManyBody().strength(-12))
    .force("center", forceCenter(0, 0).strength(0))
    .force("collide", forceCollide(14))
    .alpha(1)
    .alphaDecay(0.032)
    .stop();
  for (let tick = 0; tick < 68; tick++) simulation.tick();

  assert.ok((joined.x ?? 0) > 220, "the release that gained an edge did not ease toward the new seed");
  assert.equal(still.x, -180);
  assert.equal(still.y, -20);
  assert.equal(added.x, added.fx);
  assert.equal(pinned.x, 0);
});

test("expanding a path keeps the route pinned and leaves newcomers free", () => {
  const start = entity("artist", 1, "Basic Channel", true);
  const mid = entity("release", 2, "Phylyps Trak");
  const end = entity("artist", 3, "Mr. Lee", true);
  const cache = new Map();
  const anchors = new Set([start.id, mid.id, end.id]);
  const first = adoptGraph(
    {
      nodes: [start, mid, end],
      links: [edge(start, mid, "PRIMARY_ON"), edge(mid, end, "PRIMARY_ON")],
    },
    cache,
    "path",
    true,
    undefined,
    false,
    null,
    anchors,
  );
  assert.equal(first.keepPlaces, false);
  const route = first.nodes.map((node) => ({ id: node.id, x: node.x, y: node.y, fx: node.fx, fy: node.fy }));
  for (const node of first.nodes) {
    assert.equal(node.fx, node.x);
    assert.equal(node.fy, node.y);
  }

  const label = entity("label", 9, "Chain Reaction");
  const second = adoptGraph(
    {
      nodes: [start, mid, end, label],
      links: [edge(start, mid, "PRIMARY_ON"), edge(mid, end, "PRIMARY_ON"), edge(label, mid, "ISSUED")],
    },
    cache,
    "path",
    false,
    undefined,
    false,
    mid.id,
    anchors,
  );
  assert.equal(second.keepPlaces, true);
  for (const before of route) {
    const node = second.nodes.find((item) => item.id === before.id);
    if (!node) throw new Error("missing path node");
    assert.equal(node.x, before.x);
    assert.equal(node.y, before.y);
    assert.equal(node.fx, before.fx);
    assert.equal(node.fy, before.fy);
  }
  const added = second.nodes.find((node) => node.id === label.id);
  const host = second.nodes.find((node) => node.id === mid.id);
  if (!added || !host) throw new Error("missing expand node");
  assert.equal(added.fx, undefined);
  assert.equal(added.fy, undefined);
  assert.ok(dist(added, host) < 120, "expanded neighbor missed the path node");
  assert.ok(Math.abs((added.y ?? 0) - (host.y ?? 0)) > Math.abs((added.x ?? 0) - (host.x ?? 0)), "path expand stayed beside the route");
  assert.ok((added.y ?? 0) > (host.y ?? 0), "the lower path node did not expand below the route");

  const simulation = forceSimulation(second.nodes)
    .force(
      "link",
      forceLink(second.links)
        .id((node) => (node as { id: string }).id)
        .distance((link) => (link.kind === "ISSUED" ? 42 : 120))
        .strength((link) => (link.kind === "ISSUED" ? 0.5 : 0.05)),
    )
    .force("charge", forceManyBody().strength(-12))
    .force("center", forceCenter(0, 0).strength(0))
    .force("collide", forceCollide(14))
    .alpha(1)
    .alphaDecay(0.032)
    .stop();
  for (let tick = 0; tick < 68; tick++) simulation.tick();

  for (const before of route) {
    const node = second.nodes.find((item) => item.id === before.id);
    if (!node) throw new Error("missing path node");
    assert.equal(node.x, before.x);
    assert.equal(node.y, before.y);
  }
  assert.equal(added.fx, undefined);
  releaseHolds(second.nodes);
  for (const before of route) {
    const node = second.nodes.find((item) => item.id === before.id);
    if (!node) throw new Error("missing path node");
    assert.equal(node.fx, before.fx);
    assert.equal(node.fy, before.fy);
  }
});

function radius(node: { x?: number; y?: number }): number {
  return Math.hypot(node.x ?? 0, node.y ?? 0);
}

test("in rings, a label seed seats related labels inside releases and artists", () => {
  const seed = entity("label", 3, "Traffic", true);
  const related = entity("label", 9, "Sublabel");
  const release = entity("release", 2, "Bushwick");
  const artist = entity("artist", 1, "Aurora");
  const cache = new Map();
  const drawn = adoptGraph(
    {
      nodes: [seed, related, release, artist],
      links: [edge(seed, release, "ISSUED"), edge(related, release, "ISSUED"), edge(artist, release, "PRIMARY_ON")],
    },
    cache,
    "rings",
    true,
    "label",
  );
  const inner = drawn.nodes.find((node) => node.id === related.id);
  const middle = drawn.nodes.find((node) => node.id === release.id);
  const outer = drawn.nodes.find((node) => node.id === artist.id);
  if (!inner || !middle || !outer) throw new Error("missing node");
  assert.ok(radius(inner) < radius(middle), "related label sat outside the release");
  assert.ok(radius(middle) < radius(outer), "release sat outside the artist");
});

test("in rings, a node already on screen moves to the center when it becomes a seed", () => {
  const seed = entity("artist", 1, "Aurora", true);
  const label = entity("label", 9, "Mutual");
  const release = entity("release", 2, "Bushwick");
  const cache = new Map();
  const first = adoptGraph(
    {
      nodes: [seed, label, release],
      links: [edge(seed, release, "PRIMARY_ON"), edge(label, release, "ISSUED")],
    },
    cache,
    "rings",
    true,
    "artist",
  );
  const pinned = first.nodes.find((node) => node.id === seed.id);
  const promoted = first.nodes.find((node) => node.id === label.id);
  const kept = first.nodes.find((node) => node.id === release.id);
  if (!pinned || !promoted || !kept) throw new Error("missing node");
  assert.ok(radius(promoted) > 80, "label started off the ring");
  const before = { x: kept.x, y: kept.y };

  const extra = entity("release", 4, "Red Alert");
  const second = adoptGraph(
    {
      nodes: [seed, { ...label, seed: true }, release, extra],
      links: [edge(seed, release, "PRIMARY_ON"), edge(label, release, "ISSUED"), edge(label, extra, "ISSUED")],
    },
    cache,
    "rings",
    false,
    "artist",
  );
  assert.equal(second.keepPlaces, true);
  assert.ok(radius(promoted) < 40, `promoted seed stayed at radius ${radius(promoted)}`);
  assert.equal(promoted.fx, promoted.x);
  assert.equal(promoted.fy, promoted.y);
  assert.ok(radius(pinned) < 40, "original seed left the center");
  assert.equal(kept.x, before.x);
  assert.equal(kept.y, before.y);
  const added = second.nodes.find((node) => node.id === extra.id);
  if (!added) throw new Error("missing newcomer");
  assert.ok(radius(added) > 80, "new release missed its ring");
});

test("in rings, a seed that is not on screen yet sits at the center", () => {
  const seed = entity("artist", 1, "Aurora", true);
  const release = entity("release", 2, "Bushwick");
  const cache = new Map();
  const first = adoptGraph(
    { nodes: [seed, release], links: [edge(seed, release, "PRIMARY_ON")] },
    cache,
    "rings",
    true,
    "artist",
  );
  const pinned = first.nodes.find((node) => node.id === seed.id);
  const kept = first.nodes.find((node) => node.id === release.id);
  if (!pinned || !kept) throw new Error("missing node");
  const before = { x: kept.x, y: kept.y };

  const other = entity("artist", 3, "Other", true);
  const fresh = entity("release", 4, "Red Alert");
  const second = adoptGraph(
    {
      nodes: [seed, release, other, fresh],
      links: [edge(seed, release, "PRIMARY_ON"), edge(other, fresh, "PRIMARY_ON")],
    },
    cache,
    "rings",
    false,
    "artist",
  );
  const addedSeed = second.nodes.find((node) => node.id === other.id);
  const addedRelease = second.nodes.find((node) => node.id === fresh.id);
  if (!addedSeed || !addedRelease) throw new Error("missing newcomer");
  assert.ok(radius(addedSeed) < 40, `new seed sat at radius ${radius(addedSeed)}`);
  assert.equal(addedSeed.fx, addedSeed.x);
  assert.equal(addedSeed.fy, addedSeed.y);
  assert.ok(radius(pinned) < 40, "original seed left the center");
  assert.equal(kept.x, before.x);
  assert.equal(kept.y, before.y);
  assert.ok(radius(addedRelease) > 80, "new release missed its ring");
});

function angleOf(node: { x?: number; y?: number }): number {
  return Math.atan2(node.y ?? 0, node.x ?? 0);
}

function angleGap(a: number, b: number): number {
  const turn = Math.abs(a - b) % (Math.PI * 2);
  return Math.min(turn, Math.PI * 2 - turn);
}

function settleRings(nodes: RingBody[], links: RingLink[], focus: EntityType) {
  const radii = ringRadii(nodes, focus);
  const simulation = forceSimulation(nodes)
    .force(
      "link",
      forceLink<RingBody, GraphLink>(
        links.map((link) => ({
          source: typeof link.source === "string" ? link.source : link.source.id,
          target: typeof link.target === "string" ? link.target : link.target.id,
          kind: link.kind,
        })),
      )
        .id((node) => node.id)
        .strength(0.012),
    )
    .force("charge", forceManyBody().strength(-4))
    .force("center", forceCenter(0, 0).strength(0))
    .force("radial", forceRadial((node: RingBody) => ringRadius(node, radii), 0, 0).strength(0.95))
    .force("collide", forceCollide(14))
    .alpha(1)
    .alphaDecay(0.032)
    .stop();
  for (let tick = 0; tick < 130; tick++) simulation.tick();
}

test("in rings, expanding a release seats newcomers on its ray and a reheat leaves them there", () => {
  const seed = entity("artist", 1, "Aurora", true);
  const release = entity("release", 2, "Bushwick");
  const label = entity("label", 3, "Mutual");
  const cache = new Map();
  adoptGraph(
    { nodes: [seed, release, label], links: [edge(seed, release, "PRIMARY_ON"), edge(label, release, "ISSUED")] },
    cache,
    "rings",
    true,
    "artist",
  );
  const host = cache.get(release.id);
  if (!host) throw new Error("missing host");
  const hostAngle = angleOf(host);
  const guest = entity("artist", 8, "Guest");
  const extra = entity("label", 9, "Hessle");
  const second = adoptGraph(
    {
      nodes: [seed, release, label, guest, extra],
      links: [
        edge(seed, release, "PRIMARY_ON"),
        edge(label, release, "ISSUED"),
        edge(guest, release, "PRIMARY_ON"),
        edge(extra, release, "ISSUED"),
      ],
    },
    cache,
    "rings",
    false,
    "artist",
    false,
    release.id,
  );
  const addedGuest = second.nodes.find((node) => node.id === guest.id);
  const addedLabel = second.nodes.find((node) => node.id === extra.id);
  const keptRelease = second.nodes.find((node) => node.id === release.id);
  const keptLabel = second.nodes.find((node) => node.id === label.id);
  if (!addedGuest || !addedLabel || !keptRelease || !keptLabel) throw new Error("missing node");
  const radii = ringRadii(second.nodes, "artist");
  assert.ok(Math.abs(radius(keptRelease) - ringRadius(keptRelease, radii)) < 1, "held release left its ring");
  assert.ok(Math.abs(radius(keptLabel) - ringRadius(keptLabel, radii)) < 1, "held label left its ring");
  assert.ok(Math.abs(radius(addedGuest) - ringRadius(addedGuest, radii)) < 1, "guest missed the artist ring");
  assert.ok(Math.abs(radius(addedLabel) - ringRadius(addedLabel, radii)) < 1, "new label missed the label ring");
  assert.ok(angleGap(angleOf(addedGuest), hostAngle) < 0.35, "guest left the expanded release's ray");
  assert.ok(angleGap(angleOf(addedLabel), hostAngle) < 0.35, "new label left the expanded release's ray");
  assert.equal(addedGuest.hold, undefined);
  assert.equal(addedGuest.fx, undefined);
  assert.equal(addedLabel.hold, undefined);
  assert.equal(keptRelease.hold, undefined);
  assert.equal(keptRelease.fx, undefined);

  settleRings(second.nodes, second.links, "artist");
  releaseHolds(second.nodes);
  assert.ok(Math.abs(radius(keptRelease) - ringRadius(keptRelease, radii)) < 1, "release left its ring after settle");
  assert.ok(Math.abs(radius(addedGuest) - ringRadius(addedGuest, radii)) < 30, "guest left its ring after settle");
  assert.ok(angleGap(angleOf(addedGuest), angleOf(keptRelease)) < 0.55, "reheat walked the guest off the release");
  assert.ok(angleGap(angleOf(addedLabel), angleOf(keptRelease)) < 0.55, "reheat walked the new label off the release");
});

test("in rings, a newcomer that lands on an occupied slot is pushed apart by the settle", () => {
  const seed = entity("artist", 1, "Aurora", true);
  const label = entity("label", 3, "Mutual");
  const kept = entity("release", 2, "Bushwick");
  const cache = new Map();
  adoptGraph(
    {
      nodes: [seed, label, kept],
      links: [edge(seed, kept, "PRIMARY_ON"), edge(label, kept, "ISSUED")],
    },
    cache,
    "rings",
    true,
    "artist",
  );
  const extra = entity("release", 9, "Red Alert");
  const second = adoptGraph(
    {
      nodes: [seed, label, kept, extra],
      links: [edge(seed, kept, "PRIMARY_ON"), edge(label, kept, "ISSUED"), edge(label, extra, "ISSUED"), edge(seed, extra, "PRIMARY_ON")],
    },
    cache,
    "rings",
    false,
    "artist",
    false,
    label.id,
  );
  const host = second.nodes.find((node) => node.id === kept.id);
  const added = second.nodes.find((node) => node.id === extra.id);
  if (!host || !added) throw new Error("missing node");
  added.x = host.x;
  added.y = host.y;
  assert.equal(added.fx, undefined);
  assert.ok(dist(added, host) < 1, "newcomer did not start on the occupied slot");

  settleRings(second.nodes, second.links, "artist");
  releaseHolds(second.nodes);
  assert.ok(dist(added, host) > 20, `settle left the overlap at ${dist(added, host)}`);
  const radii = ringRadii(second.nodes, "artist");
  assert.ok(Math.abs(radius(added) - ringRadius(added, radii)) < 30, "separated newcomer left its ring");
});

test("in rings, expanding onto a packed ring lets the ring slide open", () => {
  const seed = entity("artist", 1, "Aurora", true);
  const releases = Array.from({ length: 39 }, (_, index) => entity("release", index + 2, `Cut ${index + 2}`));
  const cache = new Map();
  adoptGraph(
    {
      nodes: [seed, ...releases],
      links: releases.map((release) => edge(seed, release, "PRIMARY_ON")),
    },
    cache,
    "rings",
    true,
    "artist",
  );
  const extra = entity("release", 80, "Red Alert");
  const second = adoptGraph(
    {
      nodes: [seed, ...releases, extra],
      links: [...releases.map((release) => edge(seed, release, "PRIMARY_ON")), edge(seed, extra, "PRIMARY_ON")],
    },
    cache,
    "rings",
    false,
    "artist",
    false,
    seed.id,
  );
  const added = second.nodes.find((node) => node.id === extra.id);
  const kept = second.nodes.filter((node) => node.id !== seed.id && node.id !== extra.id);
  if (!added) throw new Error("missing newcomer");
  assert.equal(added.fx, undefined);
  assert.equal(added.hold, undefined);
  for (const node of kept) {
    assert.equal(node.fx, undefined, `${node.id} stayed pinned`);
    assert.equal(node.hold, undefined);
  }
  const before = kept.map((node) => ({ id: node.id, x: node.x, y: node.y }));

  settleRings(second.nodes, second.links, "artist");
  const radii = ringRadii(second.nodes, "artist");
  const ring = second.nodes.filter((node) => !node.seed);
  let closest = Infinity;
  for (let i = 0; i < ring.length; i++) {
    for (let j = i + 1; j < ring.length; j++) closest = Math.min(closest, dist(ring[i], ring[j]));
  }
  assert.ok(closest > 20, `packed ring stayed overlapped at ${closest}`);
  assert.ok(Math.abs(radius(added) - ringRadius(added, radii)) < 30, "newcomer left the packed ring");
  const slid = before.some((place) => {
    const node = kept.find((item) => item.id === place.id);
    return node != null && dist(node, place) > 1;
  });
  assert.ok(slid, "held neighbors never made room on the packed ring");
});

test("in rings, expanding a label keeps a bridged artist on that label's ray", () => {
  const seed = entity("artist", 1, "Aurora", true);
  const label = entity("label", 3, "Mutual");
  const kept = entity("release", 2, "Bushwick");
  const other = entity("release", 4, "Combined");
  const cache = new Map();
  adoptGraph(
    {
      nodes: [seed, label, kept, other],
      links: [edge(seed, kept, "PRIMARY_ON"), edge(label, kept, "ISSUED"), edge(seed, other, "PRIMARY_ON")],
    },
    cache,
    "rings",
    true,
    "artist",
  );
  const host = cache.get(label.id);
  if (!host) throw new Error("missing host");
  const hostAngle = angleOf(host);
  const guest = entity("artist", 8, "Guest");
  const bridge = entity("release", 9, "Reshape");
  const second = adoptGraph(
    {
      nodes: [seed, label, kept, other, guest, bridge],
      links: [
        edge(seed, kept, "PRIMARY_ON"),
        edge(label, kept, "ISSUED"),
        edge(seed, other, "PRIMARY_ON"),
        edge(label, bridge, "ISSUED"),
        edge(guest, bridge, "PRIMARY_ON"),
        edge(guest, other, "APPEARS_ON"),
      ],
    },
    cache,
    "rings",
    false,
    "artist",
    false,
    label.id,
  );
  const addedGuest = second.nodes.find((node) => node.id === guest.id);
  const addedRelease = second.nodes.find((node) => node.id === bridge.id);
  if (!addedGuest || !addedRelease) throw new Error("missing newcomer");
  assert.ok(angleGap(angleOf(addedRelease), hostAngle) < 0.35, "bridge release left the expanded label");
  assert.ok(angleGap(angleOf(addedGuest), hostAngle) < 0.35, "bridged artist followed the older release");
});

test("in rings, expanding a seed keeps the new fan together on one ray", () => {
  const seed = entity("artist", 1, "Aurora", true);
  const release = entity("release", 2, "Bushwick");
  const cache = new Map();
  adoptGraph({ nodes: [seed, release], links: [edge(seed, release, "PRIMARY_ON")] }, cache, "rings", true, "artist");
  const alias = entity("artist", 8, "Alias");
  const extra = entity("release", 9, "Red Alert");
  const label = entity("label", 3, "Mutual");
  const second = adoptGraph(
    {
      nodes: [seed, release, alias, extra, label],
      links: [
        edge(seed, release, "PRIMARY_ON"),
        edge(seed, alias, "ALIAS_OF"),
        edge(alias, extra, "PRIMARY_ON"),
        edge(label, extra, "ISSUED"),
      ],
    },
    cache,
    "rings",
    false,
    "artist",
    false,
    seed.id,
  );
  const addedAlias = second.nodes.find((node) => node.id === alias.id);
  const addedRelease = second.nodes.find((node) => node.id === extra.id);
  const addedLabel = second.nodes.find((node) => node.id === label.id);
  if (!addedAlias || !addedRelease || !addedLabel) throw new Error("missing newcomer");
  const radii = ringRadii(second.nodes, "artist");
  assert.ok(Math.abs(radius(addedAlias) - ringRadius(addedAlias, radii)) < 1, "alias missed the artist ring");
  assert.ok(Math.abs(radius(addedRelease) - ringRadius(addedRelease, radii)) < 1, "new release missed its ring");
  assert.ok(Math.abs(radius(addedLabel) - ringRadius(addedLabel, radii)) < 1, "new label missed its ring");
  assert.ok(angleGap(angleOf(addedRelease), angleOf(addedAlias)) < 0.4, "new release left the alias ray");
  assert.ok(angleGap(angleOf(addedLabel), angleOf(addedRelease)) < 0.4, "new label left the new release");
});
