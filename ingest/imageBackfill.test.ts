import assert from "node:assert/strict";
import { test } from "node:test";
import {
  IMAGE_STAGES,
  cursorHolds,
  discographyReleaseId,
  lastDiscographyPage,
  matchDiscographyCovers,
  needsImageWhere,
  parseCheckpoint,
} from "./imageBackfill.js";

test("images are filled artists, then labels, then releases", () => {
  assert.deepEqual(
    IMAGE_STAGES.map((stage) => stage.key),
    ["artists", "labels", "releases"],
  );
});

test("a resume cursor is kept only while that row is already settled", () => {
  assert.equal(cursorHolds(0, null), true);
  assert.equal(cursorHolds(10, null), false);
  assert.equal(cursorHolds(10, { imageUrl: null, thumbUrl: null, checked: false }), false);
  assert.equal(cursorHolds(10, { imageUrl: "https://i.discogs.com/a.jpg", thumbUrl: null, checked: true }), true);
  assert.equal(cursorHolds(10, { imageUrl: null, thumbUrl: null, checked: true }), true);
});

test("a checkpoint is the stage cursors plus the cover-list cursor", () => {
  assert.deepEqual(parseCheckpoint('{"artists":12,"labels":0,"releases":4}'), { artists: 12, labels: 0, releases: 4, covers: 0 });
  assert.deepEqual(parseCheckpoint('{"artists":12,"labels":0,"releases":4,"covers":9}'), {
    artists: 12,
    labels: 0,
    releases: 4,
    covers: 9,
  });
  assert.equal(parseCheckpoint('{"artists":1}'), null);
  assert.equal(parseCheckpoint("nope"), null);
  assert.equal(parseCheckpoint('{"artists":-1,"labels":0,"releases":0}'), null);
  assert.equal(parseCheckpoint('{"artists":1,"labels":0,"releases":0,"covers":-1}'), null);
});

test("catalog image walks skip artists and labels with no release", () => {
  assert.match(needsImageWhere("Artist", "catalog"), /releaseCount/);
  assert.match(needsImageWhere("Label", "catalog"), /releaseCount/);
  assert.equal(needsImageWhere("Release", "catalog").includes("releaseCount"), false);
  assert.equal(needsImageWhere("Artist", "all").includes("releaseCount"), false);
});

test("a label release list is paged only when it is cheaper than one call per cover", () => {
  assert.equal(lastDiscographyPage(80, 5), 1);
  assert.equal(lastDiscographyPage(250, 5), 3);
  assert.equal(lastDiscographyPage(5000, 5), 1);
  assert.equal(lastDiscographyPage(10, 1), 1);
});

test("discography rows match the pressing id, including a master's main release", () => {
  assert.equal(discographyReleaseId({ type: "release", id: 42 }), 42);
  assert.equal(discographyReleaseId({ type: "master", id: 7, main_release: 42 }), 42);
  assert.equal(discographyReleaseId({ type: "master", id: 7 }), null);
  const matched = matchDiscographyCovers(
    [
      { id: 42, thumb: "https://i.discogs.com/a.jpg" },
      { id: 43, thumb: "" },
      { type: "master", id: 9, main_release: 44, thumb: "https://i.discogs.com/b.jpg" },
      { id: 99, thumb: "https://i.discogs.com/other.jpg" },
    ],
    new Set([42, 43, 44]),
  );
  assert.deepEqual(matched.hits, [
    { id: 42, thumbUrl: "https://i.discogs.com/a.jpg" },
    { id: 44, thumbUrl: "https://i.discogs.com/b.jpg" },
  ]);
  assert.deepEqual(matched.misses, [43]);
});
