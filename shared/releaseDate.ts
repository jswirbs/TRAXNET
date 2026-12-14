export type DatedRelease = {
  id: number;
  name: string;
  released: string | null;
  year: number | null;
};

/**
 * Most recent release date first. A year with no month sorts after a known day in that year.
 * Releases with no date sort last, then by name.
 */
export function compareReleaseDate(a: DatedRelease, b: DatedRelease): number {
  const left = dateRank(a.released, a.year);
  const right = dateRank(b.released, b.year);
  if (left == null && right == null) return a.name.localeCompare(b.name) || a.id - b.id;
  if (left == null) return 1;
  if (right == null) return -1;
  for (let index = 0; index < left.length; index += 1) {
    const delta = right[index]! - left[index]!;
    if (delta !== 0) return delta;
  }
  return a.name.localeCompare(b.name) || a.id - b.id;
}

function dateRank(released: string | null, year: number | null): [number, number, number] | null {
  const match = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(released?.trim() ?? "");
  if (match?.[1]) {
    const parsedYear = Number(match[1]);
    const month = match[2] && match[2] !== "00" ? Number(match[2]) : 0;
    const day = match[3] && match[3] !== "00" ? Number(match[3]) : 0;
    if (parsedYear > 0 && month >= 0 && month <= 12 && day >= 0 && day <= 31) return [parsedYear, month, day];
  }
  if (year != null && year > 0) return [year, 0, 0];
  return null;
}
