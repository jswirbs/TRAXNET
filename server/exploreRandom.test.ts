import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_ALLOW_ALL } from "./path.js";
import {
  exploreAllowFrom,
  exploreCanLandFrom,
  exploreLandingOk,
  exploreNeighborTypes,
  exploreWalkHops,
  exploreWantTypes,
} from "./exploreRandom.js";

test("artist and label walks take 4 hops, and a release takes 2", () => {
  assert.equal(exploreWalkHops("artist"), 4);
  assert.equal(exploreWalkHops("label"), 4);
  assert.equal(exploreWalkHops("release"), 2);
});

test("an artist walk steps through labels, not co-artists", () => {
  assert.deepEqual(exploreNeighborTypes("artist", "artist", PATH_ALLOW_ALL), ["release", "artist"]);
  assert.deepEqual(exploreNeighborTypes("artist", "release", PATH_ALLOW_ALL), ["label"]);
  assert.deepEqual(exploreNeighborTypes("artist", "label", PATH_ALLOW_ALL), ["release"]);
});

test("a label walk steps through artists, and a release walk steps through either", () => {
  assert.deepEqual(exploreNeighborTypes("label", "label", PATH_ALLOW_ALL), ["release", "label"]);
  assert.deepEqual(exploreNeighborTypes("label", "release", PATH_ALLOW_ALL), ["artist"]);
  assert.deepEqual(exploreNeighborTypes("release", "release", PATH_ALLOW_ALL), ["artist", "label"]);
  assert.deepEqual(exploreNeighborTypes("release", "artist", PATH_ALLOW_ALL), ["release"]);
});

test("the last hop asks for the start type, even from a release", () => {
  assert.deepEqual(exploreWantTypes("artist", "release", PATH_ALLOW_ALL, false), ["label"]);
  assert.deepEqual(exploreWantTypes("artist", "release", PATH_ALLOW_ALL, true), ["artist"]);
  assert.deepEqual(exploreWantTypes("label", "release", PATH_ALLOW_ALL, true), ["label"]);
  assert.deepEqual(exploreWantTypes("release", "artist", PATH_ALLOW_ALL, true), ["release"]);
});

test("a landing hop is only taken from a node that can reach the start type", () => {
  assert.equal(exploreCanLandFrom("artist", "release"), true);
  assert.equal(exploreCanLandFrom("artist", "label"), false);
  assert.equal(exploreCanLandFrom("label", "release"), true);
  assert.equal(exploreCanLandFrom("label", "artist"), false);
  assert.equal(exploreCanLandFrom("release", "label"), true);
  assert.equal(exploreCanLandFrom("release", "release"), false);
});

test("identity hops close when those filters are off", () => {
  assert.deepEqual(exploreNeighborTypes("artist", "artist", { ...PATH_ALLOW_ALL, alias: false, member: false }), ["release"]);
  assert.deepEqual(exploreNeighborTypes("label", "label", { ...PATH_ALLOW_ALL, sublabel: false }), ["release"]);
});

test("explore walks keep artist, label, and release nodes open", () => {
  const allow = exploreAllowFrom({ artist: false, label: false, release: false, remix: false });
  assert.equal(allow.artist, true);
  assert.equal(allow.label, true);
  assert.equal(allow.release, true);
  assert.equal(allow.remix, false);
});

test("a landing must match the start type, have releases, and miss the current seeds", () => {
  const start = { type: "artist" as const, id: 1 };
  const avoid = new Set(["artist:1", "artist:2"]);
  assert.equal(exploreLandingOk(start, { type: "artist", id: 3, releaseCount: 4 }, avoid), true);
  assert.equal(exploreLandingOk(start, { type: "label", id: 3, releaseCount: 4 }, avoid), false);
  assert.equal(exploreLandingOk(start, { type: "artist", id: 2, releaseCount: 4 }, avoid), false);
  assert.equal(exploreLandingOk(start, { type: "artist", id: 3, releaseCount: 0 }, avoid), false);
  assert.equal(exploreLandingOk({ type: "release", id: 9 }, { type: "release", id: 8 }, new Set(["release:9"])), true);
});
