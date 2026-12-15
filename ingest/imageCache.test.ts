import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatImageCache,
  mergeImageCache,
  parseImageCache,
  parseImageCacheLine,
  preferImage,
  type CachedImage,
} from "./imageCache.js";

const cover: CachedImage = {
  type: "release",
  id: 42,
  imageUrl: "https://i.discogs.com/full.jpg",
  thumbUrl: "https://i.discogs.com/thumb.jpg",
  checked: true,
};

const miss: CachedImage = { type: "release", id: 42, imageUrl: null, thumbUrl: null, checked: true };

test("a cache line keeps https URLs and confirmed misses", () => {
  assert.deepEqual(parseImageCacheLine(JSON.stringify(cover)), cover);
  assert.deepEqual(parseImageCacheLine(JSON.stringify(miss)), miss);
  assert.equal(parseImageCacheLine(""), null);
  assert.equal(parseImageCacheLine('{"type":"track","id":1,"checked":true}'), null);
  assert.equal(parseImageCacheLine('{"type":"artist","id":0,"checked":true}'), null);
  assert.equal(parseImageCacheLine('{"type":"artist","id":1,"imageUrl":"http://insecure","thumbUrl":null,"checked":false}'), null);
});

test("a URL wins when the same release was stored as a miss on another node", () => {
  assert.deepEqual(preferImage(miss, cover), cover);
  assert.deepEqual(preferImage(cover, miss), cover);
  const parsed = parseImageCache(`${JSON.stringify(miss)}\n${JSON.stringify(cover)}\n`);
  assert.deepEqual(parsed.get("release:42"), cover);
});

test("merging keeps URLs the current database does not mention", () => {
  const existing = parseImageCache(`${JSON.stringify({ ...cover, type: "artist", id: 7 })}\n`);
  const incoming = [cover];
  const merged = mergeImageCache(existing, incoming);
  assert.equal(merged.size, 2);
  assert.equal(merged.get("artist:7")?.id, 7);
  assert.equal(merged.get("release:42")?.thumbUrl, cover.thumbUrl);
  const text = formatImageCache(merged.values());
  assert.deepEqual(parseImageCache(text), merged);
});
