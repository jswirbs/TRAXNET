/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { GraphPayload, SearchHit } from "../../shared/types";
import { EMPTY_GROWTH } from "./cache";
import {
  addedSeed,
  capOnlyChange,
  growthForBase,
  joinedSeed,
  mergeAddedSeed,
  removedSeed,
  sameNeighborhood,
  withClosedSeeds,
  withExpandParents,
} from "./seedJoin";

function hit(type: SearchHit["type"], id: number, name: string): SearchHit {
  return { type, id, name, thumbUrl: null, disambiguator: null };
}

function payload(nodes: GraphPayload["nodes"], links: GraphPayload["links"] = []): GraphPayload {
  return { nodes, links };
}

test("only one seed added to an existing list counts", () => {
  const aurora = hit("artist", 1, "Aurora");
  const mutual = hit("label", 2, "Mutual");
  assert.equal(addedSeed([], [aurora]), null);
  assert.equal(addedSeed([aurora], [mutual]), null);
  assert.equal(addedSeed([aurora, mutual], [aurora]), null);
  assert.equal(addedSeed([aurora], [aurora, mutual])?.id, 2);
});

test("a cap or view change does not join the current graph", () => {
  const aurora = hit("artist", 1, "Aurora");
  const mutual = hit("label", 2, "Mutual");
  assert.equal(joinedSeed("connections||100|10|artist:1", "connections||100|10|artist:1,label:2", [aurora], [aurora, mutual])?.id, 2);
  assert.equal(joinedSeed("connections||100|10|artist:1", "connections||80|10|artist:1,label:2", [aurora], [aurora, mutual]), null);
  assert.equal(joinedSeed("connections||100|10|artist:1", "related|artist|100|10|artist:1,label:2", [aurora], [aurora, mutual]), null);
});

test("only a cap change keeps the same seeds and view", () => {
  assert.equal(capOnlyChange("connections||100|10|artist:1", "connections||80|10|artist:1"), true);
  assert.equal(capOnlyChange("related|artist|100|10|artist:1", "related|artist|100|16|artist:1"), true);
  assert.equal(capOnlyChange("connections||100|10|artist:1", "connections||100|10|artist:1"), false);
  assert.equal(capOnlyChange("connections||100|10|artist:1", "related|artist|100|10|artist:1"), false);
  assert.equal(capOnlyChange("connections||100|10|artist:1", "connections||80|10|artist:1,label:2"), false);
  assert.equal(capOnlyChange("", "connections||80|10|artist:1"), false);
});

test("the same pack is the same neighborhood even when order or closed seeds differ", () => {
  const left = payload(
    [
      { id: "artist:1", entityType: "artist", discogsId: 1, name: "Aurora", seed: true },
      { id: "label:2", entityType: "label", discogsId: 2, name: "Mutual", seed: false },
    ],
    [{ source: "artist:1", target: "label:2", kind: "ISSUED" }],
  );
  left.closedSeeds = ["artist:1"];
  const right = payload(
    [
      { id: "label:2", entityType: "label", discogsId: 2, name: "Mutual", seed: false },
      { id: "artist:1", entityType: "artist", discogsId: 1, name: "Aurora", seed: true },
    ],
    [{ source: "artist:1", target: "label:2", kind: "ISSUED" }],
  );
  assert.equal(sameNeighborhood(left, right), true);
  right.nodes.push({ id: "release:3", entityType: "release", discogsId: 3, name: "Bushwick", seed: false });
  assert.equal(sameNeighborhood(left, right), false);
});

test("closed seeds can change without replacing the drawn pack", () => {
  const graph = payload([{ id: "artist:1", entityType: "artist", discogsId: 1, name: "Aurora", seed: true }]);
  graph.closedSeeds = ["artist:1"];
  assert.equal(withClosedSeeds(graph, ["artist:1"]), graph);
  assert.deepEqual(withClosedSeeds(graph, undefined).closedSeeds, undefined);
  assert.equal(withClosedSeeds(graph, undefined).nodes, graph.nodes);
});

test("merging a seed keeps the current node and marks it", () => {
  const base = payload(
    [
      { id: "artist:1", entityType: "artist", discogsId: 1, name: "Aurora", seed: true },
      { id: "label:2", entityType: "label", discogsId: 2, name: "Mutual", seed: false },
    ],
    [{ source: "artist:1", target: "label:2", kind: "ISSUED" }],
  );
  const delta = payload(
    [
      { id: "label:2", entityType: "label", discogsId: 2, name: "Mutual", seed: true },
      { id: "release:3", entityType: "release", discogsId: 3, name: "Bushwick", seed: false },
    ],
    [{ source: "label:2", target: "release:3", kind: "ISSUED" }],
  );
  const merged = mergeAddedSeed(base, delta, hit("label", 2, "Mutual"));
  const label = merged.nodes.find((node) => node.id === "label:2");
  assert.equal(label?.seed, true);
  assert.equal(base.nodes.find((node) => node.id === "label:2")?.seed, false);
  assert.ok(merged.nodes.some((node) => node.id === "release:3"));
  assert.ok(merged.links.some((link) => link.source === "label:2" && link.target === "release:3"));
});

test("a seed that is not on screen yet is inserted", () => {
  const base = payload([{ id: "artist:1", entityType: "artist", discogsId: 1, name: "Aurora", seed: true }]);
  const merged = mergeAddedSeed(base, payload([]), hit("label", 9, "Mutual"));
  const label = merged.nodes.find((node) => node.id === "label:9");
  assert.equal(label?.seed, true);
  assert.equal(label?.name, "Mutual");
});

test("only one seed removed from an existing list counts", () => {
  const aurora = hit("artist", 1, "Aurora");
  const mutual = hit("label", 2, "Mutual");
  assert.equal(removedSeed("connections||100|10|artist:1,label:2", "connections||100|10|artist:1", [aurora, mutual], [aurora])?.id, 2);
  assert.equal(removedSeed("connections||100|10|artist:1", "connections||100|10|", [aurora], []), null);
  assert.equal(removedSeed("connections||100|10|artist:1,label:2", "connections||80|10|artist:1", [aurora, mutual], [aurora]), null);
});

test("expand records the clicked node as the parent of newcomers", () => {
  const added = payload(
    [
      { id: "release:2", entityType: "release", discogsId: 2, name: "Bushwick", seed: false },
      { id: "artist:1", entityType: "artist", discogsId: 1, name: "Aurora", seed: true },
    ],
    [{ source: "artist:1", target: "release:2", kind: "PRIMARY_ON" }],
  );
  const growth = withExpandParents(EMPTY_GROWTH, "artist:1", added, new Set(["artist:1"]));
  assert.equal(growth.parents.get("release:2"), "artist:1");
  assert.equal(growth.parents.has("artist:1"), false);
});

test("expansions stay while their parent stays, and leave with a parent that left", () => {
  const remaining = payload([
    { id: "artist:1", entityType: "artist", discogsId: 1, name: "Aurora", seed: true },
    { id: "release:2", entityType: "release", discogsId: 2, name: "Bushwick", seed: false },
  ]);
  const growth = {
    extra: payload(
      [
        { id: "artist:3", entityType: "artist", discogsId: 3, name: "Kept", seed: false },
        { id: "release:4", entityType: "release", discogsId: 4, name: "Chain", seed: false },
        { id: "label:9", entityType: "label", discogsId: 9, name: "Mutual", seed: false },
        { id: "release:5", entityType: "release", discogsId: 5, name: "Gone", seed: false },
      ],
      [
        { source: "release:2", target: "artist:3", kind: "PRIMARY_ON" },
        { source: "artist:3", target: "release:4", kind: "PRIMARY_ON" },
        { source: "label:9", target: "release:5", kind: "ISSUED" },
      ],
    ),
    exhausted: new Set(["release:2", "label:9"]),
    removed: new Set(["artist:3", "label:9"]),
    parents: new Map([
      ["artist:3", "release:2"],
      ["release:4", "artist:3"],
      ["release:5", "label:9"],
    ]),
  };
  const kept = growthForBase(growth, remaining);
  assert.deepEqual(
    kept.extra.nodes.map((node) => node.id).sort(),
    ["artist:3", "release:4"],
  );
  assert.equal(kept.parents.get("artist:3"), "release:2");
  assert.equal(kept.parents.get("release:4"), "artist:3");
  assert.equal(kept.parents.has("release:5"), false);
  assert.deepEqual([...kept.exhausted], ["release:2"]);
  assert.deepEqual([...kept.removed], ["artist:3"]);
  assert.equal(
    kept.extra.links.some((link) => link.source === "label:9" || link.target === "release:5"),
    false,
  );
});

test("an expansion already drawn by the remaining neighborhood leaves the overlay", () => {
  const remaining = payload([
    { id: "artist:1", entityType: "artist", discogsId: 1, name: "Aurora", seed: true },
    { id: "release:2", entityType: "release", discogsId: 2, name: "Bushwick", seed: false },
  ]);
  const kept = growthForBase(
    {
      extra: payload([{ id: "release:2", entityType: "release", discogsId: 2, name: "Bushwick", seed: false }]),
      exhausted: new Set(),
      removed: new Set(),
      parents: new Map([["release:2", "artist:1"]]),
    },
    remaining,
  );
  assert.equal(kept.extra.nodes.length, 0);
  assert.equal(kept.parents.size, 0);
});
