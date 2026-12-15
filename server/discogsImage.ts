// Discogs allows 60 authenticated requests per rolling minute. The response
// headers are the authority for the current token; the pacer below stays inside that window.

export const DISCOGS_WINDOW_MS = 60_000;
export const DEFAULT_DISCOGS_LIMIT = 60;
export const DEFAULT_RATE_RESERVE = 5;

export type DiscogsImage = { type?: string; uri?: string; uri150?: string };

export type DiscogsPace = {
  sentAt: number[];
  pauseUntil: number;
  limit: number;
};

export function createPace(limit = DEFAULT_DISCOGS_LIMIT): DiscogsPace {
  return { sentAt: [], pauseUntil: 0, limit };
}

export function requestBudget(limit: number, reserve: number): number {
  return Math.max(1, limit - Math.max(0, reserve));
}

/** Milliseconds to wait before the next Discogs call. Zero means send now. */
export function paceWaitMs(pace: DiscogsPace, now: number, reserve: number): number {
  const recent = pace.sentAt.filter((sent) => now - sent < DISCOGS_WINDOW_MS);
  const budget = requestBudget(pace.limit, reserve);
  let wait = now < pace.pauseUntil ? pace.pauseUntil - now : 0;
  if (recent.length >= budget) {
    const oldest = recent[0] ?? now;
    wait = Math.max(wait, oldest + DISCOGS_WINDOW_MS - now);
  } else {
    const minGap = Math.ceil(DISCOGS_WINDOW_MS / budget);
    const last = recent.at(-1);
    if (last != null && now - last < minGap) wait = Math.max(wait, minGap - (now - last));
  }
  return Math.max(0, wait);
}

export function recordSend(pace: DiscogsPace, now: number): void {
  pace.sentAt = pace.sentAt.filter((sent) => now - sent < DISCOGS_WINDOW_MS);
  pace.sentAt.push(now);
}

/**
 * Line the local window up with Discogs. `remaining` counts the whole token, including the app,
 * so a shared key slows this walk down instead of tripping a 429.
 */
export function noteRateLimit(
  pace: DiscogsPace,
  now: number,
  limit: number | null,
  remaining: number | null,
  reserve: number,
): void {
  if (limit != null && limit >= 1) pace.limit = Math.min(DEFAULT_DISCOGS_LIMIT, Math.floor(limit));
  pace.sentAt = pace.sentAt.filter((sent) => now - sent < DISCOGS_WINDOW_MS);
  if (remaining == null || remaining < 0) return;
  const used = pace.limit - Math.floor(remaining);
  while (used > pace.sentAt.length) pace.sentAt.push(now);
  if (remaining <= reserve) pace.pauseUntil = Math.max(pace.pauseUntil, now + DISCOGS_WINDOW_MS);
}

export function retryAfterMs(value: string | null, now: number): number {
  if (value == null || value.trim() === "") return DISCOGS_WINDOW_MS;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const dated = Date.parse(value);
  if (Number.isFinite(dated)) return Math.max(0, dated - now);
  return DISCOGS_WINDOW_MS;
}

export function retryBackoffMs(attempt: number): number {
  return Math.min(DISCOGS_WINDOW_MS, 1000 * 2 ** Math.min(attempt, 6));
}

export function httpsUrl(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text.startsWith("https://")) return null;
  return text;
}

/** Same choice the live image fetcher makes: the primary image, otherwise the first, https only. */
export function urlsFromImages(images: DiscogsImage[] | null | undefined): { imageUrl: string | null; thumbUrl: string | null } {
  const list = images ?? [];
  const primary = list.find((image) => image.type === "primary") ?? list[0];
  const imageUrl = httpsUrl(primary?.uri);
  const thumbUrl = httpsUrl(primary?.uri150) ?? imageUrl;
  return { imageUrl, thumbUrl };
}

export function discogsAuthorization(): string | null {
  const key = process.env.DISCOGS_KEY?.trim();
  const secret = process.env.DISCOGS_SECRET?.trim();
  if (key && secret) return `Discogs key=${key}, secret=${secret}`;
  const token = process.env.DISCOGS_TOKEN?.trim();
  if (token) return `Discogs token=${token}`;
  return null;
}

export function discogsRequestHeaders(): HeadersInit {
  return {
    Authorization: discogsAuthorization() ?? "",
    "User-Agent": process.env.DISCOGS_USER_AGENT ?? "DanceInformationSystems/0.1",
    Accept: "application/json",
  };
}

export function discogsEndpoint(collection: string, id: number): string {
  const base = (process.env.DISCOGS_API_BASE ?? "https://api.discogs.com").replace(/\/$/, "");
  return `${base}/${collection}/${id}`;
}
