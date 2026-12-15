import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { httpsUrl } from "../server/discogsImage.js";
import { asNumber, withSession } from "../shared/db.js";

const CACHE_FILE = path.join(process.cwd(), ".cache", "image-urls.jsonl");
const WRITE_BATCH = 500;

export type ImageEntityType = "artist" | "label" | "release";

export type CachedImage = {
  type: ImageEntityType;
  id: number;
  imageUrl: string | null;
  thumbUrl: string | null;
  checked: boolean;
};

const LABELS: { label: "Artist" | "Label" | "Release" | "Edition"; type: ImageEntityType }[] = [
  { label: "Artist", type: "artist" },
  { label: "Label", type: "label" },
  { label: "Release", type: "release" },
  { label: "Edition", type: "release" },
];

export function imageCacheKey(row: Pick<CachedImage, "type" | "id">): string {
  return `${row.type}:${row.id}`;
}

/** A row with a URL wins over a confirmed miss for the same entity. Otherwise the later row wins. */
export function preferImage(current: CachedImage | undefined, incoming: CachedImage): CachedImage {
  if (!current) return incoming;
  const incomingHas = incoming.imageUrl != null || incoming.thumbUrl != null;
  const currentHas = current.imageUrl != null || current.thumbUrl != null;
  if (incomingHas && !currentHas) return incoming;
  if (currentHas && !incomingHas) return current;
  return incoming;
}

export function parseImageCacheLine(line: string): CachedImage | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value == null) return null;
  const body = value as Record<string, unknown>;
  if (body.type !== "artist" && body.type !== "label" && body.type !== "release") return null;
  if (typeof body.id !== "number" || !Number.isInteger(body.id) || body.id <= 0) return null;
  const imageUrl = httpsUrl(body.imageUrl);
  const thumbUrl = httpsUrl(body.thumbUrl);
  const checked = body.checked === true || imageUrl != null || thumbUrl != null;
  if (!checked) return null;
  return { type: body.type, id: body.id, imageUrl, thumbUrl, checked: true };
}

export function parseImageCache(text: string): Map<string, CachedImage> {
  const rows = new Map<string, CachedImage>();
  for (const line of text.split("\n")) {
    const row = parseImageCacheLine(line);
    if (!row) continue;
    const key = imageCacheKey(row);
    rows.set(key, preferImage(rows.get(key), row));
  }
  return rows;
}

export function formatImageCache(rows: Iterable<CachedImage>): string {
  const lines = [...rows].map((row) =>
    JSON.stringify({
      type: row.type,
      id: row.id,
      imageUrl: row.imageUrl,
      thumbUrl: row.thumbUrl,
      checked: true,
    }),
  );
  return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
}

/** Incoming rows replace the same key. Keys the incoming set does not mention stay. */
export function mergeImageCache(existing: Map<string, CachedImage>, incoming: Iterable<CachedImage>): Map<string, CachedImage> {
  const merged = new Map(existing);
  for (const row of incoming) merged.set(imageCacheKey(row), row);
  return merged;
}

/**
 * Copy settled image URLs out of the live database before a wipe.
 * An empty database leaves a cache already on disk alone, so a second ingest does not erase it.
 */
export async function rememberImages(): Promise<number> {
  const existing = await readImageCache();
  const incoming = await readImagesFromDatabase();
  if (incoming.size === 0) {
    console.log(
      existing.size === 0
        ? "No stored image URLs to keep."
        : `Keeping ${existing.size.toLocaleString("en-US")} image URLs already saved. This database has none.`,
    );
    return existing.size;
  }
  const merged = mergeImageCache(existing, incoming.values());
  await writeImageCache(merged);
  console.log(`Saved ${merged.size.toLocaleString("en-US")} image URLs to ${path.relative(process.cwd(), CACHE_FILE)}.`);
  logImageCounts(merged);
  return merged.size;
}

/** Write the saved URLs onto the nodes a fresh ingest just created. */
export async function restoreImages(): Promise<void> {
  const rows = await readImageCache();
  if (rows.size === 0) {
    console.log("No saved image URLs to restore.");
    return;
  }
  console.log(`Writing ${rows.size.toLocaleString("en-US")} saved image URLs back.`);
  const byType: Record<ImageEntityType, CachedImage[]> = { artist: [], label: [], release: [] };
  for (const row of rows.values()) byType[row.type].push(row);
  const artists = await writeImages("Artist", byType.artist);
  const labels = await writeImages("Label", byType.label);
  const editions = await writeImages("Edition", byType.release);
  const releases = await writeImages("Release", byType.release);
  const copied = await copyEditionImagesOntoReleases();
  console.log(
    `Restored image URLs on ${artists.toLocaleString("en-US")} artists, ${labels.toLocaleString("en-US")} labels, ${releases.toLocaleString("en-US")} releases, and ${editions.toLocaleString("en-US")} pressings. ${copied.toLocaleString("en-US")} releases took a cover from another pressing.`,
  );
}

async function readImagesFromDatabase(): Promise<Map<string, CachedImage>> {
  const rows = new Map<string, CachedImage>();
  for (const source of LABELS) {
    let found = 0;
    await withSession(async (session) => {
      const result = session.run(
        `MATCH (n:${source.label})
         WHERE n.imageUrl IS NOT NULL OR n.thumbUrl IS NOT NULL OR n.imageChecked = true
         RETURN n.discogsId AS id, n.imageUrl AS imageUrl, n.thumbUrl AS thumbUrl, coalesce(n.imageChecked, false) AS checked`,
      );
      for await (const record of result) {
        const id = asNumber(record.get("id"));
        if (id == null || !Number.isInteger(id) || id <= 0) continue;
        const imageUrl = httpsUrl(record.get("imageUrl"));
        const thumbUrl = httpsUrl(record.get("thumbUrl"));
        const checked = record.get("checked") === true || imageUrl != null || thumbUrl != null;
        if (!checked) continue;
        const row: CachedImage = { type: source.type, id, imageUrl, thumbUrl, checked: true };
        rows.set(imageCacheKey(row), preferImage(rows.get(imageCacheKey(row)), row));
        found += 1;
      }
    });
    console.log(`  ${source.label}: ${found.toLocaleString("en-US")} settled images`);
  }
  return rows;
}

async function writeImages(label: "Artist" | "Label" | "Release" | "Edition", rows: CachedImage[]): Promise<number> {
  let updated = 0;
  for (let index = 0; index < rows.length; index += WRITE_BATCH) {
    const batch = rows.slice(index, index + WRITE_BATCH).map((row) => ({
      id: row.id,
      imageUrl: row.imageUrl,
      thumbUrl: row.thumbUrl,
    }));
    updated += await withSession(async (session) => {
      const result = await session.executeWrite((tx) =>
        tx.run(
          `UNWIND $rows AS row
           MATCH (n:${label} {discogsId: row.id})
           SET n.imageUrl = row.imageUrl, n.thumbUrl = row.thumbUrl, n.imageChecked = true
           RETURN count(n) AS updated`,
          { rows: batch },
        ),
      );
      return asNumber(result.records[0]?.get("updated")) ?? 0;
    });
  }
  return updated;
}

/** The graph shows the album. A cover saved on another pressing of that album should show there too. */
async function copyEditionImagesOntoReleases(): Promise<number> {
  return withSession(async (session) => {
    const result = await session.executeWrite((tx) =>
      tx.run(
        `MATCH (e:Edition)
         WHERE coalesce(e.imageUrl, "") <> "" OR coalesce(e.thumbUrl, "") <> ""
         MATCH (e)-[:OF]->(r:Release)
         WHERE coalesce(r.imageUrl, "") = "" AND coalesce(r.thumbUrl, "") = ""
         WITH r, e
         ORDER BY e.discogsId = r.discogsId DESC, e.discogsId
         WITH r, collect(e)[0] AS e
         SET r.imageUrl = e.imageUrl, r.thumbUrl = e.thumbUrl, r.imageChecked = true
         RETURN count(r) AS updated`,
      ),
    );
    return asNumber(result.records[0]?.get("updated")) ?? 0;
  });
}

async function readImageCache(): Promise<Map<string, CachedImage>> {
  try {
    return parseImageCache(await readFile(CACHE_FILE, "utf8"));
  } catch (error) {
    if (isMissingFile(error)) return new Map();
    throw error;
  }
}

async function writeImageCache(rows: Map<string, CachedImage>): Promise<void> {
  await mkdir(path.dirname(CACHE_FILE), { recursive: true });
  const temp = `${CACHE_FILE}.${process.pid}.tmp`;
  await writeFile(temp, formatImageCache(rows.values()));
  await rename(temp, CACHE_FILE);
}

function logImageCounts(rows: Map<string, CachedImage>): void {
  const counts: Record<ImageEntityType, { urls: number; misses: number }> = {
    artist: { urls: 0, misses: 0 },
    label: { urls: 0, misses: 0 },
    release: { urls: 0, misses: 0 },
  };
  for (const row of rows.values()) {
    const bucket = row.imageUrl || row.thumbUrl ? "urls" : "misses";
    counts[row.type][bucket] += 1;
  }
  for (const type of ["artist", "label", "release"] as const) {
    console.log(`  ${type}: ${counts[type].urls.toLocaleString("en-US")} with a URL, ${counts[type].misses.toLocaleString("en-US")} confirmed empty`);
  }
}

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error != null && "code" in error && (error as { code?: string }).code === "ENOENT";
}
