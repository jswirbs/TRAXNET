import assert from "node:assert/strict";
import { test } from "node:test";
import { compareReleaseDate, type DatedRelease } from "./releaseDate.js";

function dated(id: number, name: string, released: string | null, year: number | null = null): DatedRelease {
  return { id, name, released, year };
}

test("releases sort most recent first, with undated titles last", () => {
  const releases = [
    dated(3, "Later", "1994-06-02", 1994),
    dated(1, "Undated", null, null),
    dated(2, "Year only", "1994", 1994),
    dated(4, "Spring", "1994-03-00", 1994),
    dated(5, "Also undated", "", null),
  ];
  const names = releases.sort(compareReleaseDate).map((release) => release.name);
  assert.deepEqual(names, ["Later", "Spring", "Year only", "Also undated", "Undated"]);
});

test("a stored year fills in when the pressing date is missing", () => {
  const releases = [dated(2, "Known", null, 1991), dated(1, "Earlier", null, 1989)];
  assert.deepEqual(releases.sort(compareReleaseDate).map((release) => release.name), ["Known", "Earlier"]);
});

test("the same date sorts by name", () => {
  const releases = [dated(2, "Zebra", "1990-01-01"), dated(1, "Alpha", "1990-01-01")];
  assert.deepEqual(releases.sort(compareReleaseDate).map((release) => release.name), ["Alpha", "Zebra"]);
});
