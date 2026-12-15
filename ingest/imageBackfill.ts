import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import neo4j from "neo4j-driver";
import {
  DEFAULT_RATE_RESERVE,
  type DiscogsImage,
  type DiscogsPace,
  createPace,
  discogsAuthorization,
  discogsEndpoint,
  discogsRequestHeaders,
  httpsUrl,
  noteRateLimit,
  paceWaitMs,
  recordSend,
  requestBudget,
  retryAfterMs,
  retryBackoffMs,
  urlsFromImages,
} from "../server/discogsImage.js";
import { asNumber, write, withSession } from "../shared/db.js";

const PAGE = 200;
const DISCOGRAPHY_PAGE = 100;
const SAVE_EVERY = 25;
const MAX_ATTEMPTS = 8;
const REQUEST_TIMEOUT_MS = 30_000;
const CHECKPOINT_FILE = path.join(process.cwd(), ".cache", "image-backfill.json");
const LOCK_FILE = path.join(process.cwd(), ".cache", "image-backfill.lock");

export const IMAGE_STAGES = [
  { key: "artists", label: "Artist", collection: "artists", noun: "Artists" },
  { key: "labels", label: "Label", collection: "labels", noun: "Labels" },
  { key: "releases", label: "Release", collection: "releases", noun: "Releases" },
] as const;

export type ImageStageKey = (typeof IMAGE_STAGES)[number]["key"];
export type ImageStage = (typeof IMAGE_STAGES)[number];
type NodeLabel = ImageStage["label"] | "Edition";

export type ImageScope = "catalog" | "all";

export type BackfillCheckpoint = Record<ImageStageKey, number> & { covers: number };

const NEEDS_IMAGE = `coalesce(n.imageUrl, "") = "" AND coalesce(n.thumbUrl, "") = "" AND coalesce(n.imageChecked, false) = false`;

/** Catalog walks skip dump rows that never show up on a release. Releases are already that catalog. */
export function needsImageWhere(label: ImageStage["label"], scope: ImageScope): string {
  if (scope === "catalog" && label !== "Release") return `${NEEDS_IMAGE} AND coalesce(n.releaseCount, 0) > 0`;
  return NEEDS_IMAGE;
}

export type DiscographyRow = { id?: number; main_release?: number; thumb?: string; type?: string };

/** Label lists use the pressing id. A master row's id is the master; the pressing id is main_release. */
export function discographyReleaseId(row: DiscographyRow): number | null {
  const id = row.type === "master" ? row.main_release : row.id;
  if (typeof id !== "number" || !Number.isInteger(id) || id <= 0) return null;
  return id;
}

/**
 * Last list page worth reading. Page 1 is always fetched so the list size is known.
 * Further pages are read only when the list is no larger than one call per missing cover.
 */
export function lastDiscographyPage(discogsItems: number, wanted: number): number {
  if (wanted < 2 || discogsItems <= 0) return 1;
  const pages = Math.ceil(discogsItems / DISCOGRAPHY_PAGE);
  if (pages > wanted) return 1;
  return pages;
}

export function matchDiscographyCovers(
  rows: DiscographyRow[],
  wanted: ReadonlySet<number>,
): { hits: { id: number; thumbUrl: string }[]; misses: number[] } {
  const hits: { id: number; thumbUrl: string }[] = [];
  const misses: number[] = [];
  const seen = new Set<number>();
  for (const row of rows) {
    const id = discographyReleaseId(row);
    if (id == null || !wanted.has(id) || seen.has(id)) continue;
    seen.add(id);
    const thumbUrl = httpsUrl(row.thumb);
    if (thumbUrl) hits.push({ id, thumbUrl });
    else misses.push(id);
  }
  return { hits, misses };
}

export type StageTotals = { images: number; misses: number };

export type BackfillResult = {
  stopped: boolean;
  limited: boolean;
  totals: Record<ImageStageKey, StageTotals>;
};

export type BackfillOptions = {
  from?: ImageStageKey;
  limit?: number;
  reserve?: number;
  /** Artists and labels with no release in this catalog are left for an on-demand fetch. Default true. */
  catalog?: boolean;
  signal?: AbortSignal;
};

type StoredImage = { imageUrl: string | null; thumbUrl: string | null; checked: boolean };

export class DiscogsAuthError extends Error {
  constructor() {
    super("Discogs rejected the credentials.");
    this.name = "DiscogsAuthError";
  }
}

export class DiscogsRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DiscogsRequestError";
  }
}

export function emptyCheckpoint(): BackfillCheckpoint {
  return { artists: 0, labels: 0, releases: 0, covers: 0 };
}

export function parseCheckpoint(text: string): BackfillCheckpoint | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value == null) return null;
  const body = value as Record<string, unknown>;
  const checkpoint = emptyCheckpoint();
  for (const stage of IMAGE_STAGES) {
    const cursor = body[stage.key];
    if (typeof cursor !== "number" || !Number.isInteger(cursor) || cursor < 0) return null;
    checkpoint[stage.key] = cursor;
  }
  if ("covers" in body) {
    const covers = body.covers;
    if (typeof covers !== "number" || !Number.isInteger(covers) || covers < 0) return null;
    checkpoint.covers = covers;
  }
  return checkpoint;
}

/**
 * The cursor is the last id this walk stored. It is still good when that row is saved or confirmed empty.
 * A reloaded catalog has the same id with neither, so the walk starts over.
 */
export function cursorHolds(cursor: number, row: StoredImage | null): boolean {
  if (cursor <= 0) return true;
  if (!row) return false;
  return row.checked || row.imageUrl != null || row.thumbUrl != null;
}

export async function runImageBackfill(options: BackfillOptions = {}): Promise<BackfillResult> {
  if (!discogsAuthorization()) {
    throw new DiscogsAuthError();
  }
  await acquireLock();
  const reserve = options.reserve ?? DEFAULT_RATE_RESERVE;
  const scope: ImageScope = options.catalog === false ? "all" : "catalog";
  const signal = options.signal ?? new AbortController().signal;
  const pace = createPace();
  const checkpoint = await loadCheckpoint();
  const totals = { artists: { images: 0, misses: 0 }, labels: { images: 0, misses: 0 }, releases: { images: 0, misses: 0 } };
  const start = Math.max(0, IMAGE_STAGES.findIndex((stage) => stage.key === (options.from ?? "artists")));
  const requests = { count: 0 };
  let limited = false;
  let announcedLimit = false;
  const budget = requestBudget(pace.limit, reserve);
  console.log("Filling images from Discogs: artists, then labels, then releases.");
  console.log(
    scope === "catalog"
      ? "Artists and labels are limited to ones with a release in this catalog. Pass --all to include the rest of the dump."
      : "Including artists and labels that have no release in this catalog.",
  );
  console.log(
    reserve > 0
      ? `Staying under the Discogs per-minute limit, leaving ${reserve} requests spare (about ${budget} a minute until Discogs says otherwise).`
      : "Staying under the Discogs per-minute limit.",
  );

  try {
    for (const stage of IMAGE_STAGES.slice(start)) {
      if (signal.aborted) return { stopped: true, limited, totals };
      if (stage.key === "releases") {
        const coverStop = await fillCovers(checkpoint, totals, requests, pace, reserve, signal, options.limit, () => {
          if (announcedLimit) return;
          announcedLimit = true;
          console.log(`Discogs allows ${pace.limit} requests a minute. This run uses ${requestBudget(pace.limit, reserve)}.`);
        });
        if (coverStop === "stopped") return { stopped: true, limited, totals };
        if (coverStop === "limited") return { stopped: false, limited: true, totals };
      }
      console.log(`Counting ${stage.noun.toLowerCase()} that still need an image.`);
      const pending = await countMissing(stage.label, scope);
      if (pending === 0) {
        console.log(`${stage.noun}: nothing left to fetch.`);
        continue;
      }
      const cursor = checkpoint[stage.key];
      if (cursor > 0 && !cursorHolds(cursor, await readStored(stage.label, cursor))) {
        console.log(`${stage.noun} were reloaded since the last run. Starting from the first missing row.`);
        checkpoint[stage.key] = 0;
        checkpoint.covers = 0;
        await persist(checkpoint);
      } else if (cursor > 0) {
        console.log(`Resuming ${stage.noun.toLowerCase()} after id ${cursor.toLocaleString("en-US")}.`);
      }
      console.log(`${stage.noun} missing an image: ${pending.toLocaleString("en-US")}.`);
      const startedAt = Date.now();
      let done = 0;
      let after = checkpoint[stage.key];
      let rewound = false;
      while (!signal.aborted) {
        const ids = await nextIds(stage.label, after, scope);
        if (ids.length === 0) {
          // The saved id can sit past a row that still needs an image (a cleared URL, or a reload that kept this one row).
          if (!rewound && after > 0 && done < pending) {
            rewound = true;
            after = 0;
            checkpoint[stage.key] = 0;
            console.log(`${stage.noun} still missing an image below the saved id. Continuing from the start.`);
            continue;
          }
          break;
        }
        for (const id of ids) {
          if (signal.aborted) return { stopped: true, limited, totals };
          if (options.limit != null && requests.count >= options.limit) {
            limited = true;
            return { stopped: false, limited, totals };
          }
          const outcome = await fetchOne(stage, id, pace, reserve, signal, () => {
            if (announcedLimit) return;
            announcedLimit = true;
            const allowed = requestBudget(pace.limit, reserve);
            console.log(`Discogs allows ${pace.limit} requests a minute. This run uses ${allowed}.`);
          });
          if (outcome === "stopped") return { stopped: true, limited, totals };
          requests.count += 1;
          done += 1;
          if (outcome === "hit") totals[stage.key].images += 1;
          else totals[stage.key].misses += 1;
          after = id;
          checkpoint[stage.key] = id;
          if (done === 1 || done % SAVE_EVERY === 0) {
            await persist(checkpoint);
            logProgress(stage, done, pending, totals[stage.key], id, startedAt);
          }
          if (options.limit != null && requests.count >= options.limit) {
            limited = true;
            return { stopped: false, limited, totals };
          }
        }
      }
      await persist(checkpoint);
      if (done > 0 && done % SAVE_EVERY !== 0) logProgress(stage, done, pending, totals[stage.key], checkpoint[stage.key], startedAt);
      console.log(`${stage.noun} finished. ${formatTotals(totals[stage.key])}.`);
    }
  } finally {
    await persist(checkpoint);
    await releaseLock();
  }
  return { stopped: signal.aborted, limited, totals };
}

async function fetchOne(
  stage: ImageStage,
  id: number,
  pace: DiscogsPace,
  reserve: number,
  signal: AbortSignal,
  onLimit: () => void,
): Promise<"hit" | "miss" | "stopped"> {
  const noun = stage.noun.slice(0, -1).toLowerCase();
  const result = await readDiscogs(discogsEndpoint(stage.collection, id), `${noun} ${id}`, pace, reserve, signal, onLimit);
  if (result === "stopped") return "stopped";
  if (result.status === 404) {
    await storeImage(stage.label, id, null, null);
    return "miss";
  }
  const urls = urlsFromImages((result.body as { images?: DiscogsImage[] } | null)?.images);
  await storeImage(stage.label, id, urls.imageUrl, urls.thumbUrl);
  return urls.imageUrl || urls.thumbUrl ? "hit" : "miss";
}

type DiscogsBody = { status: number; body: unknown };

async function readDiscogs(
  url: string,
  who: string,
  pace: DiscogsPace,
  reserve: number,
  signal: AbortSignal,
  onLimit: () => void,
): Promise<DiscogsBody | "stopped"> {
  let attempt = 0;
  while (true) {
    if (signal.aborted) return "stopped";
    const allowed = await acquire(pace, reserve, signal);
    if (!allowed) return "stopped";
    let response: Response;
    try {
      response = await fetch(url, {
        headers: discogsRequestHeaders(),
        signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      });
    } catch (error) {
      if (signal.aborted) return "stopped";
      attempt += 1;
      if (attempt >= MAX_ATTEMPTS) throw new DiscogsRequestError(giveUp(who, errorText(error)));
      await pauseFor(who, "request failed", attempt, signal);
      continue;
    }
    const now = Date.now();
    const limit = headerNumber(response.headers.get("x-discogs-ratelimit"));
    noteRateLimit(pace, now, limit, headerNumber(response.headers.get("x-discogs-ratelimit-remaining")), reserve);
    if (limit != null) onLimit();
    if (response.status === 429) {
      const wait = retryAfterMs(response.headers.get("retry-after"), now);
      pace.pauseUntil = Math.max(pace.pauseUntil, now + wait);
      await discard(response);
      console.log(`Discogs asked for a ${Math.ceil(wait / 1000)}s pause. Waiting.`);
      continue;
    }
    if (response.status === 401 || response.status === 403) {
      await discard(response);
      throw new DiscogsAuthError();
    }
    if (response.status === 404) {
      await discard(response);
      return { status: 404, body: null };
    }
    if (!response.ok) {
      await discard(response);
      attempt += 1;
      if (attempt >= MAX_ATTEMPTS) throw new DiscogsRequestError(giveUp(who, `Discogs returned ${response.status}`));
      await pauseFor(who, `Discogs returned ${response.status}`, attempt, signal);
      continue;
    }
    try {
      return { status: response.status, body: await response.json() };
    } catch (error) {
      if (signal.aborted) return "stopped";
      attempt += 1;
      if (attempt >= MAX_ATTEMPTS) throw new DiscogsRequestError(giveUp(who, errorText(error)));
      await pauseFor(who, "response was not JSON", attempt, signal);
    }
  }
}

function giveUp(who: string, reason: string): string {
  return `${who}: ${reason} after ${MAX_ATTEMPTS} tries. Run pnpm fetch-images again to retry it.`;
}

async function pauseFor(who: string, reason: string, attempt: number, signal: AbortSignal): Promise<void> {
  const delay = retryBackoffMs(attempt);
  console.log(`${who}: ${reason}. Retrying in ${Math.ceil(delay / 1000)}s.`);
  await sleep(delay, signal);
}

async function fillCovers(
  checkpoint: BackfillCheckpoint,
  totals: Record<ImageStageKey, StageTotals>,
  requests: { count: number },
  pace: DiscogsPace,
  reserve: number,
  signal: AbortSignal,
  limit: number | undefined,
  onLimit: () => void,
): Promise<"stopped" | "limited" | null> {
  if (checkpoint.releases > 0 && !cursorHolds(checkpoint.releases, await readStored("Release", checkpoint.releases))) {
    console.log("Releases were reloaded since the last run. Reading release covers from the start.");
    checkpoint.releases = 0;
    checkpoint.covers = 0;
    await persist(checkpoint);
  } else if (checkpoint.covers > 0) {
    const label = await readStored("Label", checkpoint.covers);
    if (label == null) {
      console.log("Labels were reloaded since the last run. Reading release covers from the start.");
      checkpoint.covers = 0;
      await persist(checkpoint);
    } else {
      console.log(`Resuming release covers after label ${checkpoint.covers.toLocaleString("en-US")}.`);
    }
  }
  console.log("Fetching release covers from label discographies, up to 100 per request.");
  let labelsDone = 0;
  let visited = 0;
  let after = checkpoint.covers;
  while (!signal.aborted) {
    const labelIds = await nextCoverLabels(after);
    if (labelIds.length === 0) break;
    for (const labelId of labelIds) {
      if (signal.aborted) return "stopped";
      if (limit != null && requests.count >= limit) return "limited";
      after = labelId;
      visited += 1;
      const releaseIds = await missingReleaseIds(labelId);
      if (releaseIds.length < 2) {
        checkpoint.covers = labelId;
        if (visited % SAVE_EVERY === 0) await persist(checkpoint);
        continue;
      }
      const outcome = await scanLabelReleases(labelId, releaseIds, totals, requests, pace, reserve, signal, limit, onLimit);
      if (outcome) return outcome;
      labelsDone += 1;
      checkpoint.covers = labelId;
      if (labelsDone === 1 || labelsDone % SAVE_EVERY === 0) {
        await persist(checkpoint);
        console.log(`Release covers ${labelsDone.toLocaleString("en-US")} labels · ${formatTotals(totals.releases)} · label ${labelId.toLocaleString("en-US")}`);
      }
    }
  }
  await persist(checkpoint);
  if (labelsDone > 0) console.log(`Label lists finished. ${formatTotals(totals.releases)}.`);
  return signal.aborted ? "stopped" : null;
}

async function scanLabelReleases(
  labelId: number,
  releaseIds: number[],
  totals: Record<ImageStageKey, StageTotals>,
  requests: { count: number },
  pace: DiscogsPace,
  reserve: number,
  signal: AbortSignal,
  limit: number | undefined,
  onLimit: () => void,
): Promise<"stopped" | "limited" | null> {
  const wanted = new Set(releaseIds);
  let lastPage = 1;
  for (let page = 1; page <= lastPage; page += 1) {
    if (signal.aborted) return "stopped";
    if (limit != null && requests.count >= limit) return "limited";
    if (wanted.size === 0) break;
    const result = await readDiscogs(labelReleasesUrl(labelId, page), `label ${labelId} releases`, pace, reserve, signal, onLimit);
    if (result === "stopped") return "stopped";
    requests.count += 1;
    if (result.status === 404) return null;
    const list = readDiscographyBody(result.body);
    if (page === 1) lastPage = lastDiscographyPage(list.items, releaseIds.length);
    const matched = matchDiscographyCovers(list.releases, wanted);
    for (const id of [...matched.hits.map((hit) => hit.id), ...matched.misses]) wanted.delete(id);
    await storeCovers(matched.hits, matched.misses);
    totals.releases.images += matched.hits.length;
    totals.releases.misses += matched.misses.length;
  }
  return null;
}

function labelReleasesUrl(id: number, page: number): string {
  return `${discogsEndpoint("labels", id)}/releases?per_page=${DISCOGRAPHY_PAGE}&page=${page}`;
}

function readDiscographyBody(body: unknown): { items: number; releases: DiscographyRow[] } {
  if (typeof body !== "object" || body == null) return { items: 0, releases: [] };
  const record = body as { pagination?: { items?: number }; releases?: DiscographyRow[] };
  const items = record.pagination?.items;
  return {
    items: typeof items === "number" && items >= 0 ? items : 0,
    releases: Array.isArray(record.releases) ? record.releases : [],
  };
}

async function nextCoverLabels(after: number): Promise<number[]> {
  return withSession(async (session) => {
    const result = await session.run(
      `MATCH (l:Label)
       WHERE l.discogsId > $after AND coalesce(l.releaseCount, 0) >= 2
       RETURN l.discogsId AS id
       ORDER BY l.discogsId
       LIMIT $limit`,
      { after, limit: neo4j.int(40) },
    );
    const ids: number[] = [];
    for (const record of result.records) {
      const id = asNumber(record.get("id"));
      if (id != null) ids.push(id);
    }
    return ids;
  });
}

async function missingReleaseIds(labelId: number): Promise<number[]> {
  return withSession(async (session) => {
    const result = await session.run(
      `MATCH (l:Label {discogsId: $id})-[:ISSUED]->(r:Release)
       WHERE ${NEEDS_IMAGE.replaceAll("n.", "r.")}
       RETURN collect(r.discogsId) AS ids`,
      { id: labelId },
    );
    const ids: number[] = [];
    const value = result.records[0]?.get("ids");
    if (!Array.isArray(value)) return ids;
    for (const item of value) {
      const id = asNumber(item);
      if (id != null) ids.push(id);
    }
    return ids;
  });
}

async function acquire(pace: DiscogsPace, reserve: number, signal: AbortSignal): Promise<boolean> {
  let announced = false;
  while (!signal.aborted) {
    const now = Date.now();
    const wait = paceWaitMs(pace, now, reserve);
    if (wait <= 0) {
      recordSend(pace, now);
      return true;
    }
    if (!announced && wait >= 5_000) {
      announced = true;
      console.log(`Discogs rate limit reached. Pausing ${Math.ceil(wait / 1000)}s.`);
    }
    await sleep(Math.min(wait, 1_000), signal);
  }
  return false;
}

// imageCount is 0 in current dumps because they omit <images>, so it cannot tell who has a photo.
async function countMissing(label: ImageStage["label"], scope: ImageScope): Promise<number> {
  return withSession(async (session) => {
    const result = await session.run(
      `MATCH (n:${label})
       WHERE ${needsImageWhere(label, scope)}
       RETURN count(n) AS pending`,
    );
    return asNumber(result.records[0]?.get("pending")) ?? 0;
  });
}

async function nextIds(label: ImageStage["label"], after: number, scope: ImageScope): Promise<number[]> {
  return withSession(async (session) => {
    const result = await session.run(
      `MATCH (n:${label})
       WHERE n.discogsId > $after
         AND ${needsImageWhere(label, scope)}
       RETURN n.discogsId AS id
       ORDER BY n.discogsId
       LIMIT $limit`,
      { after, limit: neo4j.int(PAGE) },
    );
    const ids: number[] = [];
    for (const record of result.records) {
      const id = asNumber(record.get("id"));
      if (id != null) ids.push(id);
    }
    return ids;
  });
}

async function readStored(label: ImageStage["label"], id: number): Promise<StoredImage | null> {
  return withSession(async (session) => {
    const result = await session.run(
      `MATCH (n:${label} {discogsId: $id})
       RETURN n.imageUrl AS imageUrl, n.thumbUrl AS thumbUrl, coalesce(n.imageChecked, false) AS checked`,
      { id },
    );
    const record = result.records[0];
    if (!record) return null;
    return {
      imageUrl: httpsUrl(record.get("imageUrl")),
      thumbUrl: httpsUrl(record.get("thumbUrl")),
      checked: record.get("checked") === true,
    };
  });
}

async function storeCovers(hits: { id: number; thumbUrl: string }[], misses: number[]): Promise<void> {
  if (hits.length === 0 && misses.length === 0) return;
  await write(async (tx) => {
    if (hits.length > 0) {
      await tx.run(
        `UNWIND $rows AS row
         MATCH (n:Release {discogsId: row.id})
         WHERE coalesce(n.imageUrl, "") = "" AND coalesce(n.thumbUrl, "") = ""
         SET n.thumbUrl = row.thumbUrl, n.imageChecked = true`,
        { rows: hits },
      );
      await tx.run(
        `UNWIND $rows AS row
         MATCH (n:Edition {discogsId: row.id})
         WHERE coalesce(n.imageUrl, "") = "" AND coalesce(n.thumbUrl, "") = ""
         SET n.thumbUrl = row.thumbUrl, n.imageChecked = true`,
        { rows: hits },
      );
    }
    if (misses.length > 0) {
      await tx.run(
        `UNWIND $ids AS id
         MATCH (n:Release {discogsId: id})
         WHERE coalesce(n.imageUrl, "") = "" AND coalesce(n.thumbUrl, "") = ""
         SET n.imageUrl = null, n.thumbUrl = null, n.imageChecked = true`,
        { ids: misses },
      );
      await tx.run(
        `UNWIND $ids AS id
         MATCH (n:Edition {discogsId: id})
         WHERE coalesce(n.imageUrl, "") = "" AND coalesce(n.thumbUrl, "") = ""
         SET n.imageUrl = null, n.thumbUrl = null, n.imageChecked = true`,
        { ids: misses },
      );
    }
  });
}

async function storeImage(label: ImageStage["label"], id: number, imageUrl: string | null, thumbUrl: string | null): Promise<void> {
  await write(async (tx) => {
    if (label === "Release") await tx.run(imageWrite("Edition"), { id, imageUrl, thumbUrl });
    await tx.run(imageWrite(label), { id, imageUrl, thumbUrl });
  });
}

function imageWrite(label: NodeLabel): string {
  return `MATCH (n:${label} {discogsId: $id})
          WHERE coalesce(n.imageUrl, "") = "" AND coalesce(n.thumbUrl, "") = ""
          SET n.imageUrl = $imageUrl, n.thumbUrl = $thumbUrl, n.imageChecked = true`;
}

function logProgress(stage: ImageStage, done: number, pending: number, totals: StageTotals, id: number, startedAt: number): void {
  const left = Math.max(0, pending - done);
  console.log(
    `${stage.noun} ${done.toLocaleString("en-US")} · ${formatTotals(totals)} · id ${id.toLocaleString("en-US")} · ${formatRate(done, startedAt)}${formatRemaining(left, done, startedAt)}`,
  );
}

function formatTotals(totals: StageTotals): string {
  return `${totals.images.toLocaleString("en-US")} images, ${totals.misses.toLocaleString("en-US")} none`;
}

function formatRate(done: number, startedAt: number): string {
  const minutes = (Date.now() - startedAt) / 60_000;
  if (minutes < 0.25 || done === 0) return "warming up";
  return `${Math.round(done / minutes)}/min`;
}

function formatRemaining(left: number, done: number, startedAt: number): string {
  const minutes = (Date.now() - startedAt) / 60_000;
  if (minutes < 0.25 || done === 0 || left === 0) return "";
  const remain = left / (done / minutes);
  if (remain < 90) return ` · about ${Math.ceil(remain)} min left`;
  const hours = remain / 60;
  if (hours < 48) return ` · about ${Math.ceil(hours)} hr left`;
  const days = hours / 24;
  return ` · about ${Math.ceil(days)} days left`;
}

async function loadCheckpoint(): Promise<BackfillCheckpoint> {
  try {
    const text = await readFile(CHECKPOINT_FILE, "utf8");
    return parseCheckpoint(text) ?? emptyCheckpoint();
  } catch (error) {
    if (isMissingFile(error)) return emptyCheckpoint();
    console.error(`Could not read ${CHECKPOINT_FILE}. Starting from the first missing row.`);
    return emptyCheckpoint();
  }
}

let checkpointWarning = false;
let lockHeld = false;

async function acquireLock(): Promise<void> {
  await mkdir(path.dirname(LOCK_FILE), { recursive: true });
  try {
    await writeFile(LOCK_FILE, `${process.pid}\n`, { flag: "wx" });
    lockHeld = true;
    return;
  } catch (error) {
    if (!isCode(error, "EEXIST")) throw error;
  }
  const pid = Number((await readFile(LOCK_FILE, "utf8")).trim());
  if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && alive(pid)) {
    throw new DiscogsRequestError(`pnpm fetch-images is already running (pid ${pid}).`);
  }
  await unlink(LOCK_FILE).catch(() => undefined);
  try {
    await writeFile(LOCK_FILE, `${process.pid}\n`, { flag: "wx" });
  } catch (error) {
    if (isCode(error, "EEXIST")) throw new DiscogsRequestError("pnpm fetch-images is already running.");
    throw error;
  }
  lockHeld = true;
}

async function releaseLock(): Promise<void> {
  if (!lockHeld) return;
  lockHeld = false;
  try {
    const pid = Number((await readFile(LOCK_FILE, "utf8")).trim());
    if (pid === process.pid) await unlink(LOCK_FILE);
  } catch {
    // The lock is already gone.
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function isCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error != null && "code" in error && error.code === code;
}

async function persist(checkpoint: BackfillCheckpoint): Promise<void> {
  const file = CHECKPOINT_FILE;
  try {
    await mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    await writeFile(tmp, `${JSON.stringify(checkpoint)}\n`);
    await rename(tmp, file);
  } catch (error) {
    if (checkpointWarning) return;
    checkpointWarning = true;
    console.error(`Could not save the resume point (${errorText(error)}). Finished rows are still saved in the database.`);
  }
}

function headerNumber(value: string | null): number | null {
  if (value == null || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
    function done() {
      clearTimeout(timer);
      resolve();
    }
  });
}

async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error != null && "code" in error && error.code === "ENOENT";
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  return "request failed";
}
