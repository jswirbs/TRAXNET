import { asNumber, asString, withSession } from "../shared/db.js";
import type { EntityType, SearchHit, Seed } from "../shared/types.js";
import { catalog, neoLabel } from "./cypher.js";
import { pathAllowFrom, pickWalkStep, type PathAllow } from "./path.js";
import { resolveSeed } from "./queries.js";

const RELS = "ISSUED|PRIMARY_ON|APPEARS_ON|REMIXED|ALIAS_OF|SUBLABEL_OF|MEMBER_OF";
const WALK_ATTEMPTS = 16;
const EMPTY_ATTEMPTS = 8;
const WALK_EXTRA_HOPS = 2;

/** Artist and label walks stay 4 hops. A release walks 2 hops, through one shared artist or label. */
export function exploreWalkHops(type: EntityType): number {
  return type === "release" ? 2 : 4;
}

/** Edge filters match Pathfinder. Artist, label, and release stay open as walk nodes. */
export function exploreAllowFrom(value: unknown): PathAllow {
  const allow = pathAllowFrom(value);
  return { ...allow, artist: true, label: true, release: true };
}

/** Neighbor types a Connections walk may step to from here. */
export function exploreNeighborTypes(
  startType: EntityType,
  currentType: EntityType,
  allow: PathAllow,
): EntityType[] {
  if (startType === "artist") {
    if (currentType === "artist") {
      const types: EntityType[] = ["release"];
      if (allow.alias || allow.member) types.push("artist");
      return types;
    }
    if (currentType === "release") return ["label"];
    return ["release"];
  }
  if (startType === "label") {
    if (currentType === "label") {
      const types: EntityType[] = ["release"];
      if (allow.sublabel) types.push("label");
      return types;
    }
    if (currentType === "release") return ["artist"];
    return ["release"];
  }
  if (currentType === "release") return ["artist", "label"];
  return ["release"];
}

/** Intermediate hops follow Connections. The last hop lands on the start type. */
export function exploreWantTypes(
  startType: EntityType,
  currentType: EntityType,
  allow: PathAllow,
  last: boolean,
): EntityType[] {
  return last ? [startType] : exploreNeighborTypes(startType, currentType, allow);
}

/** True when this node can step onto the start type in one Connections hop. */
export function exploreCanLandFrom(startType: EntityType, currentType: EntityType): boolean {
  if (startType === "release") return currentType === "artist" || currentType === "label";
  if (startType === "artist") return currentType === "artist" || currentType === "release";
  return currentType === "label" || currentType === "release";
}

export function exploreLandingOk(
  start: Seed,
  hit: { type: EntityType; id: number; releaseCount?: number },
  avoid: ReadonlySet<string>,
): boolean {
  if (hit.type !== start.type) return false;
  if (hit.id === start.id) return false;
  if (avoid.has(`${hit.type}:${hit.id}`)) return false;
  if (hit.type !== "release" && (hit.releaseCount ?? 0) <= 0) return false;
  return true;
}

/** A random artist or label with releases, or a same-type walk from the latest seed. */
export async function exploreRandomSeed(
  seeds: Seed[],
  walkSeed: number,
  allow: PathAllow = exploreAllowFrom(undefined),
): Promise<SearchHit | null> {
  if (seeds.length === 0) return randomCatalogSeed();
  const resolved = await Promise.all(seeds.map(resolveSeed));
  const start = resolved[resolved.length - 1]!;
  const avoid = new Set(resolved.map((seed) => `${seed.type}:${seed.id}`));
  return walkExploreSeed(start, walkSeed, allow, avoid);
}

async function randomCatalogSeed(): Promise<SearchHit | null> {
  for (let attempt = 0; attempt < EMPTY_ATTEMPTS; attempt += 1) {
    const hit = await withSession(async (session) => {
      const result = await session.run(
        `MATCH (r:Release)
         WITH r, rand() AS roll
         ORDER BY roll
         LIMIT 1
         CALL {
           WITH r
           MATCH (a:Artist)-[:PRIMARY_ON|APPEARS_ON|REMIXED]->(r)
           WHERE ${catalog("a")} AND coalesce(a.releaseCount, 0) > 0
           RETURN a.discogsId AS id, a.name AS name, a.thumbUrl AS thumbUrl, "artist" AS type
           UNION
           WITH r
           MATCH (l:Label)-[:ISSUED]->(r)
           WHERE ${catalog("l")} AND coalesce(l.releaseCount, 0) > 0
           RETURN l.discogsId AS id, l.name AS name, l.thumbUrl AS thumbUrl, "label" AS type
         }
         WITH id, name, thumbUrl, type, rand() AS pick
         ORDER BY pick
         LIMIT 1
         RETURN id, name, thumbUrl, type`,
        {},
        { timeout: 10_000 },
      );
      return hitFromRecord(result.records[0]);
    });
    if (hit) return hit;
  }
  return null;
}

async function walkExploreSeed(
  start: Seed,
  walkSeed: number,
  allow: PathAllow,
  avoid: ReadonlySet<string>,
): Promise<SearchHit | null> {
  const home = `${start.type}:${start.id}`;
  const hops = exploreWalkHops(start.type);
  const known = new Map<string, SearchHit & { releaseCount: number }>();
  for (let attempt = 0; attempt < WALK_ATTEMPTS; attempt += 1) {
    const salt = walkSeed + attempt * 997;
    const endKey = await walkFixed(home, start.type, hops, salt, avoid, async (key, stepSalt, last) => {
      const from = parseKey(key);
      if (!from) return [];
      const neighbors = await sampleExploreNeighbors(from, start.type, stepSalt, allow, last);
      const keys: string[] = [];
      for (const neighbor of neighbors) {
        const neighborKey = `${neighbor.type}:${neighbor.id}`;
        if (neighborKey === key) continue;
        known.set(neighborKey, neighbor);
        keys.push(neighborKey);
      }
      return keys;
    });
    if (!endKey) continue;
    const hit = known.get(endKey) ?? (await lookupHit(endKey));
    if (!hit || !exploreLandingOk(start, hit, avoid)) continue;
    return {
      type: hit.type,
      id: hit.id,
      name: hit.name,
      thumbUrl: hit.thumbUrl,
      disambiguator: null,
    };
  }
  return null;
}

async function walkFixed(
  start: string,
  startType: EntityType,
  hops: number,
  seed: number,
  avoid: ReadonlySet<string>,
  neighborsOf: (key: string, salt: number, last: boolean) => Promise<readonly string[]>,
): Promise<string | null> {
  const visited = new Set<string>([start]);
  let current = start;
  let previous: string | null = null;
  for (let step = 0; step < hops + WALK_EXTRA_HOPS; step += 1) {
    const from = parseKey(current);
    const last = step >= hops - 1 && !!from && exploreCanLandFrom(startType, from.type);
    const neighbors = await neighborsOf(current, seed + step * 131, last);
    const blocked = last ? [...avoid].find((key) => key !== start) : undefined;
    const next = pickWalkStep(neighbors, previous, start, blocked, last, seed + step * 997, visited);
    if (!next || next === current) return null;
    previous = current;
    visited.add(next);
    current = next;
    const landed = parseKey(current);
    if (step + 1 >= hops && landed?.type === startType && current !== start && !avoid.has(current)) {
      return current;
    }
  }
  return null;
}

async function sampleExploreNeighbors(
  from: Seed,
  startType: EntityType,
  salt: number,
  allow: PathAllow,
  last: boolean,
): Promise<Array<SearchHit & { releaseCount: number }>> {
  const wantTypes = exploreWantTypes(startType, from.type, allow, last);
  if (wantTypes.length === 0) return [];
  const records = await withSession(async (session) => {
    const result = await session.run(
      `MATCH (n)
       WHERE n.discogsId = $id
         AND (
           ($type = "artist" AND n:Artist) OR
           ($type = "label" AND n:Label) OR
           ($type = "release" AND n:Release)
         )
       MATCH (n)-[rel:${RELS}]-(m)
       WHERE m <> n
         AND (m:Artist OR m:Label OR m:Release)
         AND ${catalog("m")}
         AND (
           (m:Artist AND $wantArtist) OR
           (m:Label AND $wantLabel) OR
           (m:Release AND $wantRelease)
         )
         AND (
           (type(rel) = "REMIXED" AND $remix) OR
           (type(rel) = "ALIAS_OF" AND $alias) OR
           (type(rel) = "MEMBER_OF" AND $member) OR
           (type(rel) = "SUBLABEL_OF" AND $sublabel) OR
           type(rel) IN ["ISSUED", "PRIMARY_ON", "APPEARS_ON"]
         )
         AND ($compilation OR NOT m:Release OR coalesce(m.compilation, false) = false)
         AND (NOT m:Artist OR coalesce(m.releaseCount, 0) > 0 OR NOT $last)
         AND (NOT m:Label OR coalesce(m.releaseCount, 0) > 0 OR NOT $last)
       WITH DISTINCT m, (coalesce(m.discogsId, 0) + $salt) % 9973 AS rank, coalesce(m.discogsId, 0) AS discogsId
       ORDER BY rank, discogsId
       LIMIT 48
       RETURN labels(m) AS labels, m.discogsId AS id, coalesce(m.name, m.title, "") AS name,
              m.thumbUrl AS thumbUrl, coalesce(m.releaseCount, 0) AS releaseCount`,
      {
        id: from.id,
        type: from.type,
        salt: Math.abs(Math.trunc(salt)) % 9973,
        wantArtist: wantTypes.includes("artist"),
        wantLabel: wantTypes.includes("label"),
        wantRelease: wantTypes.includes("release"),
        remix: allow.remix,
        alias: allow.alias,
        member: allow.member,
        sublabel: allow.sublabel,
        compilation: allow.compilation,
        last,
      },
      { timeout: 10_000 },
    );
    return result.records;
  });
  return records.flatMap((record) => {
    const id = asNumber(record.get("id"));
    const type = typeFromLabels(record.get("labels"));
    if (id == null || !type) return [];
    return [
      {
        type,
        id,
        name: asString(record.get("name")) ?? "",
        thumbUrl: asString(record.get("thumbUrl")),
        disambiguator: null,
        releaseCount: asNumber(record.get("releaseCount")) ?? 0,
      },
    ];
  });
}

async function lookupHit(key: string): Promise<(SearchHit & { releaseCount: number }) | null> {
  const seed = parseKey(key);
  if (!seed) return null;
  return withSession(async (session) => {
    const field = seed.type === "release" ? "n.title" : "n.name";
    const result = await session.run(
      `MATCH (n:${neoLabel(seed.type)} {discogsId: $id})
       RETURN ${field} AS name, n.thumbUrl AS thumbUrl, coalesce(n.releaseCount, 0) AS releaseCount`,
      { id: seed.id },
    );
    const record = result.records[0];
    if (!record) return null;
    return {
      type: seed.type,
      id: seed.id,
      name: asString(record.get("name")) ?? "",
      thumbUrl: asString(record.get("thumbUrl")),
      disambiguator: null,
      releaseCount: asNumber(record.get("releaseCount")) ?? 0,
    };
  });
}

function hitFromRecord(record: { get(key: string): unknown } | undefined): SearchHit | null {
  if (!record) return null;
  const id = asNumber(record.get("id"));
  const type = record.get("type");
  if (id == null || (type !== "artist" && type !== "label" && type !== "release")) return null;
  return {
    type,
    id,
    name: asString(record.get("name")) ?? "",
    thumbUrl: asString(record.get("thumbUrl")),
    disambiguator: null,
  };
}

function parseKey(key: string): Seed | null {
  const split = key.split(":");
  const type = split[0];
  const id = Number(split[1]);
  if ((type !== "artist" && type !== "label" && type !== "release") || !Number.isFinite(id)) return null;
  return { type, id };
}

function typeFromLabels(value: unknown): EntityType | null {
  const labels = Array.isArray(value) ? value.map(String) : [];
  if (labels.includes("Artist")) return "artist";
  if (labels.includes("Label")) return "label";
  if (labels.includes("Release")) return "release";
  return null;
}
