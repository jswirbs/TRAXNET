import type { GraphPayload, SearchHit } from "../../shared/types";
import type { GraphGrowth } from "./cache";
import { mergeGraph } from "./showGraph";

function seedKey(seed: { type: string; id: number }): string {
  return `${seed.type}:${seed.id}`;
}

function keyPrefix(key: string): string {
  const split = key.lastIndexOf("|");
  return split === -1 ? key : key.slice(0, split);
}

/** Same seeds and view, different node or related cap. The neighborhood on screen can stay until the new pack is compared. */
export function capOnlyChange(previousKey: string, nextKey: string): boolean {
  if (!previousKey || previousKey === nextKey) return false;
  const previous = previousKey.split("|");
  const next = nextKey.split("|");
  return (
    previous.length === 5 &&
    next.length === 5 &&
    previous[0] === next[0] &&
    previous[1] === next[1] &&
    previous[4] === next[4] &&
    (previous[2] !== next[2] || previous[3] !== next[3])
  );
}

function nodeStamp(node: GraphPayload["nodes"][number]): string {
  return `${node.id}\0${node.seed ? 1 : 0}`;
}

function linkStamp(link: GraphPayload["links"][number]): string {
  return `${link.kind}\0${link.source}\0${link.target}\0${link.score ?? ""}`;
}

/** True when two packs draw the same nodes and connections. Caps and closed seeds are ignored. */
export function sameNeighborhood(left: GraphPayload, right: GraphPayload): boolean {
  if (left.nodes.length !== right.nodes.length || left.links.length !== right.links.length) return false;
  const nodes = new Set(left.nodes.map(nodeStamp));
  if (right.nodes.some((node) => !nodes.has(nodeStamp(node)))) return false;
  const links = new Set(left.links.map(linkStamp));
  return right.links.every((link) => links.has(linkStamp(link)));
}

/** Keep the drawn pack, and take closed-seed flags from the new cap when those changed. */
export function withClosedSeeds(graph: GraphPayload, closedSeeds: string[] | undefined): GraphPayload {
  const previous = graph.closedSeeds ?? [];
  const next = closedSeeds ?? [];
  if (previous.length === next.length && previous.every((id) => next.includes(id))) return graph;
  return { ...graph, closedSeeds: next.length > 0 ? [...next] : undefined };
}

/**
 * The seed to fold into the graph already on screen.
 * A different view, related target, or node cap still replaces the neighborhood.
 */
export function joinedSeed(previousKey: string, nextKey: string, previous: SearchHit[], next: SearchHit[]): SearchHit | null {
  const added = addedSeed(previous, next);
  if (!added || !previousKey || keyPrefix(previousKey) !== keyPrefix(nextKey)) return null;
  return added;
}

/**
 * The one seed taken off an existing list.
 * A different view, related target, or node cap still replaces the neighborhood.
 */
export function removedSeed(previousKey: string, nextKey: string, previous: SearchHit[], next: SearchHit[]): SearchHit | null {
  if (!previousKey || keyPrefix(previousKey) !== keyPrefix(nextKey)) return null;
  if (previous.length < 2 || next.length !== previous.length - 1) return null;
  const nextIds = new Set(next.map(seedKey));
  const removed = previous.filter((seed) => !nextIds.has(seedKey(seed)));
  if (removed.length !== 1 || !next.every((seed) => previous.some((item) => seedKey(item) === seedKey(seed)))) return null;
  return removed[0] ?? null;
}

/** The one seed added onto an existing list. A replacement, removal, or first seed is not an add. */
export function addedSeed(previous: SearchHit[], next: SearchHit[]): SearchHit | null {
  if (previous.length === 0 || next.length !== previous.length + 1) return null;
  const prev = new Set(previous.map(seedKey));
  const added = next.filter((seed) => !prev.has(seedKey(seed)));
  if (added.length !== 1) return null;
  const nextIds = new Set(next.map(seedKey));
  if (!previous.every((seed) => nextIds.has(seedKey(seed)))) return null;
  return added[0] ?? null;
}

function copyPayload(payload: GraphPayload): GraphPayload {
  return {
    nodes: payload.nodes.map((node) => ({ ...node })),
    links: payload.links.map((link) => ({ ...link })),
    closedSeeds: payload.closedSeeds ? [...payload.closedSeeds] : undefined,
  };
}

/**
 * Keep expansions whose parent is still in the remaining neighborhood, or is itself a kept expansion.
 * Extra nodes already drawn by that neighborhood leave the overlay.
 */
export function growthForBase(growth: GraphGrowth, base: GraphPayload): GraphGrowth {
  const alive = new Set(base.nodes.map((node) => node.id));
  const pending = growth.extra.nodes.filter((node) => !alive.has(node.id));
  const kept: GraphPayload["nodes"] = [];
  let grew = true;
  while (grew) {
    grew = false;
    for (let index = pending.length - 1; index >= 0; index -= 1) {
      const node = pending[index];
      if (!node) continue;
      const parent = growth.parents.get(node.id);
      if (!parent || !alive.has(parent)) continue;
      alive.add(node.id);
      kept.push(node);
      pending.splice(index, 1);
      grew = true;
    }
  }
  const parents = new Map<string, string>();
  for (const node of kept) {
    const parent = growth.parents.get(node.id);
    if (parent) parents.set(node.id, parent);
  }
  return {
    extra: {
      nodes: kept,
      links: growth.extra.links.filter((link) => alive.has(link.source) && alive.has(link.target)),
    },
    exhausted: new Set([...growth.exhausted].filter((id) => alive.has(id))),
    removed: new Set([...growth.removed].filter((id) => alive.has(id))),
    parents,
  };
}

/** Record the expanded node as the parent of newcomers. Nodes already on screen keep any parent they had. */
export function withExpandParents(growth: GraphGrowth, parentId: string, added: GraphPayload, present: ReadonlySet<string>): GraphGrowth {
  const parents = new Map(growth.parents);
  for (const node of added.nodes) {
    if (present.has(node.id) || parents.has(node.id) || node.id === parentId) continue;
    parents.set(node.id, parentId);
  }
  return { ...growth, parents };
}

/** Keep the current neighborhood and fold in one seed's own graph. That seed is marked, wherever it already sat. */
export function mergeAddedSeed(base: GraphPayload, delta: GraphPayload, seed: SearchHit): GraphPayload {
  const merged = mergeGraph(copyPayload(base), copyPayload(delta)) ?? copyPayload(base);
  const id = seedKey(seed);
  let nodes = merged.nodes.map((node) => (node.id === id ? { ...node, seed: true } : node));
  if (!nodes.some((node) => node.id === id)) {
    nodes = [
      ...nodes,
      {
        id,
        entityType: seed.type,
        discogsId: seed.id,
        name: seed.name,
        seed: true,
        thumbUrl: seed.thumbUrl,
      },
    ];
  }
  const closed = new Set([...(base.closedSeeds ?? []), ...(delta.closedSeeds ?? [])]);
  return { nodes, links: merged.links, closedSeeds: closed.size > 0 ? [...closed] : undefined };
}
