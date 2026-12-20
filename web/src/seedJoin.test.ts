/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { GraphPayload, SearchHit } from "../../shared/types";
import { EMPTY_GROWTH } from "./cache";
import {
  addedSeed,
  bakeGrowth,
  capOnlyChange,
  dropRemovedSeed,
  joinedSeed,
  mergeAddedSeed,
  removedSeed,
  sameNeighborhood,
  withClosedSeeds,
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

test("a seed that still touches the other cluster stays, and its own neighbors leave", () => {
  const aurora = hit("artist", 1, "Aurora");
  const mutual = hit("label", 9, "Mutual");
  const base = payload(
    [
      { id: "artist:1", entityType: "artist", discogsId: 1, name: "Aurora", seed: true },
      { id: "release:2", entityType: "release", discogsId: 2, name: "Bushwick", seed: false },
      { id: "label:9", entityType: "label", discogsId: 9, name: "Mutual", seed: true },
      { id: "release:4", entityType: "release", discogsId: 4, name: "Red Alert", seed: false },
    ],
    [
      { source: "artist:1", target: "release:2", kind: "PRIMARY_ON" },
      { source: "label:9", target: "release:2", kind: "ISSUED" },
      { source: "label:9", target: "release:4", kind: "ISSUED" },
    ],
  );
  base.closedSeeds = ["artist:1", "label:9"];
  const trimmed = dropRemovedSeed(base, mutual, [aurora]);
  assert.equal(base.nodes.find((node) => node.id === "label:9")?.seed, true);
  const label = trimmed.nodes.find((node) => node.id === "label:9");
  assert.equal(label?.seed, false);
  assert.ok(trimmed.nodes.some((node) => node.id === "release:2"));
  assert.equal(trimmed.nodes.some((node) => node.id === "release:4"), false);
  assert.ok(trimmed.links.some((link) => link.source === "label:9" && link.target === "release:2"));
  assert.deepEqual(trimmed.closedSeeds, ["artist:1"]);
});

test("a seed outside the other cluster leaves with its neighbors", () => {
  const aurora = hit("artist", 1, "Aurora");
  const mutual = hit("label", 9, "Mutual");
  const trimmed = dropRemovedSeed(
    payload(
      [
        { id: "artist:1", entityType: "artist", discogsId: 1, name: "Aurora", seed: true },
        { id: "release:2", entityType: "release", discogsId: 2, name: "Bushwick", seed: false },
        { id: "label:9", entityType: "label", discogsId: 9, name: "Mutual", seed: true },
        { id: "release:4", entityType: "release", discogsId: 4, name: "Red Alert", seed: false },
      ],
      [
        { source: "artist:1", target: "release:2", kind: "PRIMARY_ON" },
        { source: "label:9", target: "release:4", kind: "ISSUED" },
      ],
    ),
    mutual,
    [aurora],
  );
  assert.deepEqual(
    trimmed.nodes.map((node) => node.id),
    ["artist:1", "release:2"],
  );
  assert.equal(trimmed.nodes.find((node) => node.id === "artist:1")?.seed, true);
});

test("baking keeps expanded nodes and drops ones the user removed", () => {
  const base = payload([{ id: "artist:1", entityType: "artist", discogsId: 1, name: "Aurora", seed: true }]);
  const baked = bakeGrowth(base, {
    ...EMPTY_GROWTH,
    extra: payload([{ id: "release:2", entityType: "release", discogsId: 2, name: "Kept", seed: false }]),
    removed: new Set(["release:4"]),
  });
  assert.ok(baked.nodes.some((node) => node.id === "release:2"));
  const dropped = bakeGrowth(
    payload([
      { id: "artist:1", entityType: "artist", discogsId: 1, name: "Aurora", seed: true },
      { id: "release:4", entityType: "release", discogsId: 4, name: "Gone", seed: false },
    ]),
    { ...EMPTY_GROWTH, removed: new Set(["release:4"]) },
  );
  assert.equal(
    dropped.nodes.some((node) => node.id === "release:4"),
    false,
  );
});
