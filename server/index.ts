import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import {
  DEFAULT_NODE_CAP,
  DEFAULT_RELATED_COUNT,
  MAX_NODE_CAP,
  MAX_RELATED_COUNT,
  MIN_NODE_CAP,
  MIN_RELATED_COUNT,
} from "../shared/constants.js";
import type { EntityType, ExploreMode, ImageRequestNode, PathKind, Seed } from "../shared/types.js";
import { expandAround } from "./expand.js";
import { graphFor } from "./graph.js";
import { ensureImage, fetchImages } from "./images.js";
import { exploreAllowFrom, exploreRandomSeed } from "./exploreRandom.js";
import { catalogPath, isQueryTimeout, pathAllowFrom, PathRequestError, randomWalkPath } from "./path.js";
import { playbackFor } from "./playback.js";
import { entityDetail, exploreRows, search, summarizeEntities } from "./queries.js";
import { searchYouTube } from "./youtube.js";

const app = new Hono();
app.use("*", cors());

app.get("/api/search", async (c) => {
  return c.json(await search(c.req.query("q") ?? ""));
});

app.post("/api/related", async (c) => {
  const body = await c.req.json().catch(() => null);
  const seeds = parseSeeds(body?.seeds);
  const mode = parseMode(body?.mode);
  if (!seeds || !mode) return c.json({ error: "seeds and mode are required" }, 400);
  const limit =
    mode === "related"
      ? clampRange(body?.limit, DEFAULT_RELATED_COUNT, MIN_RELATED_COUNT, MAX_RELATED_COUNT)
      : clampRange(body?.limit, DEFAULT_NODE_CAP, MIN_NODE_CAP, MAX_NODE_CAP);
  const target = parseType(body?.target) ?? undefined;
  return c.json(await exploreRows(seeds, mode, limit, mode === "related" ? target : undefined));
});

app.post("/api/path", async (c) => {
  const body = await c.req.json().catch(() => null);
  const stops = parseStops(body?.stops);
  const kind = parsePathKind(body?.kind);
  if (!stops || !kind) return c.json({ error: "stops and kind are required" }, 400);
  const seed = Number.isFinite(Number(body?.seed)) ? Math.round(Number(body.seed)) : Date.now();
  const avoid = typeof body?.avoid === "string" && body.avoid.length > 0 && body.avoid.length <= 2000 ? body.avoid : undefined;
  try {
    return c.json(await catalogPath(stops, kind, seed, avoid, pathAllowFrom(body?.show)));
  } catch (error) {
    if (error instanceof PathRequestError) return c.json({ error: error.code }, 400);
    if (isQueryTimeout(error)) return c.json({ error: "timeout" }, 504);
    throw error;
  }
});

app.post("/api/path/walk", async (c) => {
  const body = await c.req.json().catch(() => null);
  const start = parseOneSeed(body?.start);
  const kind = parsePathKind(body?.kind);
  if (!start || !kind) return c.json({ error: "start and kind are required" }, 400);
  const seed = Number.isFinite(Number(body?.seed)) ? Math.round(Number(body.seed)) : Date.now();
  const pathSeed = Number.isFinite(Number(body?.pathSeed)) ? Math.round(Number(body.pathSeed)) : seed;
  const avoid = parseOneSeed(body?.avoid) ?? undefined;
  try {
    const result = await randomWalkPath(start, seed, kind, pathSeed, pathAllowFrom(body?.show), avoid);
    if (!result) return c.json({ error: "no_walk" }, 404);
    return c.json(result);
  } catch (error) {
    if (isQueryTimeout(error)) return c.json({ error: "timeout" }, 504);
    throw error;
  }
});

app.post("/api/explore/random", async (c) => {
  const body = await c.req.json().catch(() => null);
  const seeds = parseSeedList(body?.seeds ?? [], 0);
  if (!seeds) return c.json({ error: "seeds are required" }, 400);
  const seed = Number.isFinite(Number(body?.seed)) ? Math.round(Number(body.seed)) : Date.now();
  try {
    const hit = await exploreRandomSeed(seeds, seed, exploreAllowFrom(body?.show));
    if (!hit) return c.json({ error: "no_walk" }, 404);
    return c.json(hit);
  } catch (error) {
    if (isQueryTimeout(error)) return c.json({ error: "timeout" }, 504);
    throw error;
  }
});

app.post("/api/graph", async (c) => {
  const body = await c.req.json().catch(() => null);
  const seeds = parseSeeds(body?.seeds);
  const mode = parseMode(body?.mode);
  if (!seeds || !mode) return c.json({ error: "seeds and mode are required" }, 400);
  const nodeCap = clampRange(body?.nodeCap, DEFAULT_NODE_CAP, MIN_NODE_CAP, MAX_NODE_CAP);
  const relatedCount = clampRange(body?.relatedCount, DEFAULT_RELATED_COUNT, MIN_RELATED_COUNT, MAX_RELATED_COUNT);
  const target = parseType(body?.target) ?? undefined;
  return c.json(await graphFor(seeds, mode, nodeCap, mode === "related" ? target : undefined, relatedCount));
});

app.post("/api/expand", async (c) => {
  const body = await c.req.json().catch(() => null);
  const type = parseType(body?.type);
  const id = Number(body?.id);
  const present = parseSeedList(body?.present, 0);
  if (!type || !Number.isFinite(id) || !present || present.length > 2000) {
    return c.json({ error: "type, id, and present are required" }, 400);
  }
  const limit = clampRange(body?.limit, 8, 1, 12);
  return c.json(await expandAround({ type, id }, present, limit));
});

app.get("/api/entities/summary", async (c) => {
  const refs = parseSummaryRefs(c.req.query("refs"));
  return c.json(await summarizeEntities(refs));
});

app.get("/api/entities/:type/:id/playback", async (c) => {
  const type = parseType(c.req.param("type"));
  const id = Number(c.req.param("id"));
  if (!type || !Number.isFinite(id)) return c.json({ error: "unknown entity" }, 400);
  const payload = await playbackFor(type, id);
  if (!payload) return c.json({ error: "not found" }, 404);
  return c.json(payload);
});

app.get("/api/entities/:type/:id", async (c) => {
  const type = parseType(c.req.param("type"));
  const id = Number(c.req.param("id"));
  if (!type || !Number.isFinite(id)) return c.json({ error: "unknown entity" }, 400);
  const detail = await entityDetail(type, id);
  if (!detail) return c.json({ error: "not found" }, 404);
  return c.json(detail);
});

app.get("/api/youtube-search", async (c) => {
  const q = c.req.query("q") ?? "";
  return c.json(await searchYouTube(q));
});

app.post("/api/entities/:type/:id/image", async (c) => {
  const type = parseType(c.req.param("type"));
  const id = Number(c.req.param("id"));
  if (!type || !Number.isFinite(id)) return c.json({ error: "unknown entity" }, 400);
  return c.json(await ensureImage(type, id));
});

app.post("/api/images", async (c) => {
  const body = await c.req.json().catch(() => null);
  const nodes = parseImageNodes(body?.nodes);
  if (!nodes) return c.json({ error: "nodes are required" }, 400);
  return c.json(await fetchImages(nodes, false, body?.priority === true));
});

const port = Number(process.env.PORT ?? 8787);
const hostname = process.env.HOST ?? "127.0.0.1";
serve({ fetch: app.fetch, port, hostname }, () => {
  console.log(`API listening on http://${hostname}:${port}`);
});

function parseSummaryRefs(value: string | undefined): Seed[] {
  if (!value) return [];
  const refs: Seed[] = [];
  for (const part of value.split(",")) {
    if (refs.length >= 32) break;
    const match = /^(artist|label|release):(\d+)$/.exec(part.trim());
    if (!match) continue;
    refs.push({ type: match[1] as EntityType, id: Number(match[2]) });
  }
  return refs;
}

function parseMode(value: unknown): ExploreMode | null {
  return value === "connections" || value === "related" ? value : null;
}

function parseType(value: unknown): EntityType | null {
  return value === "artist" || value === "label" || value === "release" ? value : null;
}

function parseImageNodes(value: unknown): ImageRequestNode[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 500) return null;
  const nodes: ImageRequestNode[] = [];
  for (const item of value) {
    const type = parseType(item?.type);
    const id = Number(item?.id);
    if (!type || !Number.isFinite(id)) return null;
    nodes.push({
      type,
      id,
      ...(item?.failed === true ? { failed: true } : {}),
      ...(item?.anchor === true ? { anchor: true } : {}),
    });
  }
  return nodes;
}

function parseSeeds(value: unknown): Seed[] | null {
  return parseSeedList(value, 1);
}

function parseStops(value: unknown): Seed[] | null {
  return parseSeedList(value, 2);
}

function parseOneSeed(value: unknown): Seed | null {
  if (!value || typeof value !== "object") return null;
  const record = value as { type?: unknown; id?: unknown };
  const type = parseType(record.type);
  const id = Number(record.id);
  if (!type || !Number.isFinite(id)) return null;
  return { type, id };
}

function parseSeedList(value: unknown, min: number): Seed[] | null {
  if (!Array.isArray(value) || value.length < min) return null;
  const seeds: Seed[] = [];
  for (const item of value) {
    const type = parseType(item?.type);
    const id = Number(item?.id);
    if (!type || !Number.isFinite(id)) return null;
    seeds.push({ type, id });
  }
  return seeds;
}

function parsePathKind(value: unknown): PathKind | null {
  return value === "shortest" || value === "random" ? value : null;
}

function clampRange(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}
