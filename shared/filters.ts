/** Connections a path, a neighborhood, and its scores may use. Artists, labels, and releases always stay. */
export type GraphFilters = {
  alias: boolean;
  member: boolean;
  sublabel: boolean;
  remix: boolean;
  compilation: boolean;
};

export const FILTERS_ALL: GraphFilters = {
  alias: true,
  member: true,
  sublabel: true,
  remix: true,
  compilation: true,
};

const KEYS = Object.keys(FILTERS_ALL) as (keyof GraphFilters)[];

/** Missing keys stay open. An explicit false is the only way to close a connection. */
export function filtersFrom(value: unknown): GraphFilters {
  const filters = { ...FILTERS_ALL };
  if (!value || typeof value !== "object") return filters;
  const record = value as Record<string, unknown>;
  for (const key of KEYS) {
    if (record[key] === false) filters[key] = false;
  }
  return filters;
}

/** Credits that still count. A primary credit is always included. */
export function creditTypes(filters: GraphFilters): string {
  const types = ["PRIMARY_ON"];
  if (filters.compilation) types.push("APPEARS_ON");
  if (filters.remix) types.push("REMIXED");
  return types.join("|");
}

/**
 * Appearances and remixes, without the primary credit.
 * Null when both are closed, so a credit-neighbor query can be skipped.
 */
export function extraCreditTypes(filters: GraphFilters): string | null {
  const types: string[] = [];
  if (filters.compilation) types.push("APPEARS_ON");
  if (filters.remix) types.push("REMIXED");
  return types.length > 0 ? types.join("|") : null;
}

/** Shared-roster credits. Remixes are a separate score, not a roster point. */
export function rosterTypes(filters: GraphFilters): string {
  return filters.compilation ? "PRIMARY_ON|APPEARS_ON" : "PRIMARY_ON";
}

/** Cypher predicate. `true` while compilation releases stay in the query. */
export function releaseAllowed(release: string, filters: GraphFilters): string {
  if (filters.compilation) return "true";
  return `coalesce(${release}.compilation, false) = false`;
}
