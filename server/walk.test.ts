import assert from "node:assert/strict";
import { test } from "node:test";
import { pickWalkStep, walkHops, walkOnce } from "./path.js";

test("a walk is 5 to 8 hops and the seed fixes the length", () => {
  const lengths = [0, 1, 2, 3].map((seed) => walkHops(seed));
  assert.deepEqual([...lengths].sort((a, b) => a - b), [5, 6, 7, 8]);
  assert.equal(walkHops(11), walkHops(11));
  for (let seed = -4; seed < 12; seed += 1) {
    const hops = walkHops(seed);
    assert.ok(hops >= 5 && hops <= 8);
  }
});

test("a step does not reverse, and the last step leaves the start and the current stop", () => {
  assert.equal(pickWalkStep(["prev", "next"], "prev", "start", undefined, false, 0), "next");
  assert.equal(pickWalkStep(["prev"], "prev", "start", undefined, false, 0), "prev");
  assert.equal(pickWalkStep(["start", "avoid", "keep"], "prev", "start", "avoid", true, 0), "keep");
  assert.equal(pickWalkStep(["c", "b"], null, "a", undefined, false, 2), pickWalkStep(["b", "c"], null, "a", undefined, false, 2));
  const seen = new Set(["start", "old"]);
  assert.equal(pickWalkStep(["old", "fresh"], "prev", "start", undefined, false, 0, seen), "fresh");
});

test("walkOnce follows the open direction for a fixed seed", async () => {
  const line = (key: string) => {
    const index = Number(key.slice(1));
    const keys: string[] = [];
    if (index > 0) keys.push(`n${index - 1}`);
    if (index < 12) keys.push(`n${index + 1}`);
    return keys;
  };
  assert.equal(await walkOnce("n0", 0, undefined, async (key) => line(key)), "n5");
  assert.equal(await walkOnce("n0", 3, undefined, async (key) => line(key)), "n8");
  assert.equal(await walkOnce("n0", 0, "n5", async (key) => line(key)), null);
  assert.equal(await walkOnce("n0", 0, undefined, async (key) => line(key)), await walkOnce("n0", 0, undefined, async (key) => line(key)));
});
