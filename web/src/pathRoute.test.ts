import assert from "node:assert/strict";
import { test } from "node:test";
import { pathHopForRoute, pathRouteId } from "./pathRoute";

test("a hop pulses only on the walk it was taken from", () => {
  const first = pathRouteId([{ id: "artist:1" }, { id: "release:4" }, { id: "artist:2" }]);
  const next = pathRouteId([{ id: "artist:1" }, { id: "label:9" }, { id: "artist:2" }]);
  const track = { hopIndex: 1, routeId: first };
  assert.equal(pathHopForRoute(track, first), 1);
  assert.equal(pathHopForRoute(track, next), undefined);
  assert.equal(pathHopForRoute(track, ""), undefined);
  assert.equal(pathHopForRoute({ hopIndex: 0, routeId: first }, first), 0);
  assert.equal(pathHopForRoute({ hopIndex: 1 }, first), undefined);
});
