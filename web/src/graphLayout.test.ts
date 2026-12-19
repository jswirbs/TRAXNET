/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation } from "d3-force";
import type { EntityType, GraphLink, GraphLinkKind, GraphNode } from "../../shared/types";

// GraphView's force-graph import reads window while the module loads.
const g = globalThis as typeof globalThis & { window?: unknown; document?: unknown };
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
g.window = {
  innerWidth: 1024,
  innerHeight: 768,
  devicePixelRatio: 1,
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  getComputedStyle: () => new Proxy({}, { get: () => "" }),
};
g.document = {
  createElement: element,
  createElementNS: element,
  createTextNode: element,
  head: element(),
  body: element(),
  documentElement: element(),
  getElementsByTagName: () => [element()],
  querySelector: () => null,
};
const { adoptGraph, releaseHolds } = await import("./GraphView");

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
