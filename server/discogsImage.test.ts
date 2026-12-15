import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DISCOGS_WINDOW_MS,
  createPace,
  noteRateLimit,
  paceWaitMs,
  requestBudget,
  retryAfterMs,
  retryBackoffMs,
  urlsFromImages,
} from "./discogsImage.js";

test("primary Discogs image wins, and only https URLs are kept", () => {
  assert.deepEqual(
    urlsFromImages([
      { type: "secondary", uri: "https://i.discogs.com/second.jpg", uri150: "https://i.discogs.com/second-150.jpg" },
      { type: "primary", uri: "https://i.discogs.com/primary.jpg", uri150: "https://i.discogs.com/primary-150.jpg" },
    ]),
    { imageUrl: "https://i.discogs.com/primary.jpg", thumbUrl: "https://i.discogs.com/primary-150.jpg" },
  );
  assert.deepEqual(urlsFromImages([{ uri: "http://i.discogs.com/plain.jpg", uri150: "https://i.discogs.com/plain-150.jpg" }]), {
    imageUrl: null,
    thumbUrl: "https://i.discogs.com/plain-150.jpg",
  });
  assert.deepEqual(urlsFromImages([{ uri: "  https://i.discogs.com/only.jpg  " }]), {
    imageUrl: "https://i.discogs.com/only.jpg",
    thumbUrl: "https://i.discogs.com/only.jpg",
  });
  assert.deepEqual(urlsFromImages([]), { imageUrl: null, thumbUrl: null });
  assert.deepEqual(urlsFromImages(undefined), { imageUrl: null, thumbUrl: null });
});

test("requests are spaced across the Discogs minute, and a full window waits", () => {
  const pace = createPace(60);
  assert.equal(requestBudget(60, 5), 55);
  assert.equal(paceWaitMs(pace, 0, 5), 0);
  pace.sentAt = [0];
  assert.equal(paceWaitMs(pace, 0, 0), 1000);
  pace.sentAt = Array.from({ length: 55 }, (_, index) => index);
  assert.equal(paceWaitMs(pace, 54, 5), DISCOGS_WINDOW_MS - 54);
  pace.sentAt = [0];
  assert.equal(paceWaitMs(pace, DISCOGS_WINDOW_MS, 0), 0);
});

test("a spent Discogs budget pauses, including traffic from the app", () => {
  const pace = createPace(60);
  noteRateLimit(pace, 1_000, 60, 5, 5);
  assert.equal(pace.pauseUntil, 1_000 + DISCOGS_WINDOW_MS);
  assert.equal(pace.sentAt.length, 55);
  assert.equal(paceWaitMs(pace, 1_000, 5), DISCOGS_WINDOW_MS);
  noteRateLimit(pace, 2_000, 25, 20, 5);
  assert.equal(pace.limit, 25);
});

test("Retry-After accepts seconds and an HTTP date", () => {
  assert.equal(retryAfterMs("2", 0), 2000);
  assert.equal(retryAfterMs(null, 0), DISCOGS_WINDOW_MS);
  const now = Date.parse("2026-01-01T00:00:00.000Z");
  assert.equal(retryAfterMs("Thu, 01 Jan 2026 00:00:05 GMT", now), 5000);
});

test("retries back off and then hold at a minute", () => {
  assert.equal(retryBackoffMs(1), 2000);
  assert.equal(retryBackoffMs(2), 4000);
  assert.equal(retryBackoffMs(8), DISCOGS_WINDOW_MS);
});
