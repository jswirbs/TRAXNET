import { keepSeedComponent } from "../../shared/connected";
import type { GraphPayload, SearchHit } from "../../shared/types";
import type { GraphGrowth } from "./cache";
import { mergeGraph, withoutNodes } from "./showGraph";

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

/** The graph on screen, including expands, without nodes the user has removed. */
export function bakeGrowth(base: GraphPayload, growth: GraphGrowth): GraphPayload {
  const merged = mergeGraph(copyPayload(base), copyPayload(growth.extra)) ?? copyPayload(base);
  return withoutNodes(merged, growth.removed) ?? merged;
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

/**
 * Take one seed off the graph already on screen.
 * The node stays, unmarked, when it still touches the other seeds' cluster.
 * A node that would not be drawn without that seed leaves with it.
 */
export function dropRemovedSeed(base: GraphPayload, seed: SearchHit, remaining: SearchHit[]): GraphPayload {
  const id = seedKey(seed);
  const still = new Set(remaining.map(seedKey));
  const copied = copyPayload(base);
  const nodes = copied.nodes.map((node) => ({ ...node, seed: still.has(node.id) }));
  const restNodes = nodes.filter((node) => node.id !== id);
  const restLinks = copied.links.filter((link) => link.source !== id && link.target !== id);
  const kept = keepSeedComponent(restNodes, restLinks);
  const keptIds = new Set(kept.nodes.map((node) => node.id));
  const bridges = copied.links.filter((link) => {
    const other = link.source === id ? link.target : link.target === id ? link.source : "";
    return other !== "" && keptIds.has(other);
  });
  const stay = bridges.length > 0;
  const present = new Set(keptIds);
  if (stay) present.add(id);
  const closedSeeds = (copied.closedSeeds ?? []).filter((seedId) => seedId !== id && present.has(seedId));
  return {
    nodes: nodes.filter((node) => (node.id === id ? stay : keptIds.has(node.id))),
    links: stay ? [...kept.links, ...bridges] : kept.links,
    closedSeeds: closedSeeds.length > 0 ? closedSeeds : undefined,
  };
}
