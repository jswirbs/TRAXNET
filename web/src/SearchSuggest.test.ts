import assert from "node:assert/strict";
import { test } from "node:test";
import { nextSearchIndex } from "./searchActive";

test("arrow keys wrap through the search results", () => {
  assert.equal(nextSearchIndex(0, 1, 4), 1);
  assert.equal(nextSearchIndex(3, 1, 4), 0);
  assert.equal(nextSearchIndex(0, -1, 4), 3);
  assert.equal(nextSearchIndex(2, -1, 4), 1);
});

test("an empty result list stays on the first index", () => {
  assert.equal(nextSearchIndex(0, 1, 0), 0);
  assert.equal(nextSearchIndex(2, -1, 0), 0);
});
