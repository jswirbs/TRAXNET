import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_ALLOW_ALL, neighborAllowed, pathAllowFrom } from "./path.js";

const artist = { type: "artist" as const, id: 2 };
const release = { type: "release" as const, id: 9, compilation: true };
const stops = new Set(["artist:1", "release:9"]);

test("a remix hop is closed even when it lands on a stop", () => {
  const allow = { ...PATH_ALLOW_ALL, remix: false };
  assert.equal(neighborAllowed("REMIXED", release, stops, allow), false);
  assert.equal(neighborAllowed("PRIMARY_ON", release, stops, PATH_ALLOW_ALL), true);
});

test("a compilation release stays when it is a stop and drops otherwise", () => {
  const allow = { ...PATH_ALLOW_ALL, compilation: false };
  assert.equal(neighborAllowed("PRIMARY_ON", { type: "release", id: 9, compilation: true }, stops, allow), true);
  assert.equal(neighborAllowed("PRIMARY_ON", artist, stops, allow), true);
  assert.equal(neighborAllowed("APPEARS_ON", { type: "release", id: 4, compilation: true }, stops, allow), false);
  assert.equal(neighborAllowed("PRIMARY_ON", { type: "release", id: 4 }, stops, allow), true);
});

test("pathAllowFrom treats a missing body as everything allowed", () => {
  assert.deepEqual(pathAllowFrom(undefined), PATH_ALLOW_ALL);
  assert.equal(pathAllowFrom({ alias: false, remix: false }).alias, false);
  assert.equal(pathAllowFrom({ alias: false }).member, true);
  assert.equal(pathAllowFrom({ artist: false }).remix, true);
});
