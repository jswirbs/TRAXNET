import assert from "node:assert/strict";
import { test } from "node:test";
import { creditTypes, extraCreditTypes, filtersFrom, releaseAllowed, rosterTypes, FILTERS_ALL } from "./filters.js";

test("a missing body leaves every connection open", () => {
  assert.deepEqual(filtersFrom(undefined), FILTERS_ALL);
  assert.equal(filtersFrom({ alias: false, remix: false }).alias, false);
  assert.equal(filtersFrom({ alias: false }).member, true);
  assert.equal(filtersFrom({ artist: false }).remix, true);
});

test("closed remixes and compilations leave the credit pattern and the release predicate", () => {
  const filters = { ...FILTERS_ALL, remix: false, compilation: false };
  assert.equal(creditTypes(filters), "PRIMARY_ON");
  assert.equal(extraCreditTypes(filters), null);
  assert.equal(rosterTypes(filters), "PRIMARY_ON");
  assert.equal(releaseAllowed("r", filters), "coalesce(r.compilation, false) = false");
  assert.equal(creditTypes(FILTERS_ALL), "PRIMARY_ON|APPEARS_ON|REMIXED");
  assert.equal(releaseAllowed("r", FILTERS_ALL), "true");
});
