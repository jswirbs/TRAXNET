import type { CompanyCredit, Credit, EntityType, Track } from "../../shared/types";

export type CreditLine = {
  key: string;
  kind: "person" | "company";
  role: string;
  name: string;
  /** Track position and title, or a catalog number. */
  note: string | null;
  /** Null when there is no id to open. */
  entity: EntityType | null;
  id: number;
  /** First company, when people are listed above it. */
  breakBefore: boolean;
};

/** People and companies for the credits disclosure. The main artist is already a fact. */
export function creditLines(record: {
  type: string;
  credits: readonly Credit[];
  companies: readonly CompanyCredit[];
  tracklist: readonly Track[];
}): CreditLine[] {
  if (record.type !== "release") return [];
  const positions = trackPositions(record.tracklist);
  const people = record.credits.flatMap((credit, index): CreditLine[] => {
    if (credit.scope === "release" && (credit.role === "Main" || credit.role === "Primary")) return [];
    const name = printedName(credit.anv, credit.name);
    if (!name) return [];
    const track = credit.scope === "track" ? trackNote(credit.track, positions) : null;
    return [
      {
        key: `person-${credit.id}-${index}`,
        kind: "person",
        role: credit.role.trim(),
        name,
        note: track,
        entity: credit.id > 0 ? "artist" : null,
        id: credit.id,
        breakBefore: false,
      },
    ];
  });
  const companies = record.companies.flatMap((company, index): CreditLine[] => {
    const name = company.name.trim();
    if (!name) return [];
    return [
      {
        key: `company-${company.id}-${index}`,
        kind: "company",
        role: company.entityType.trim(),
        name,
        note: catalogNote(company.catno),
        entity: company.id > 0 ? "label" : null,
        id: company.id,
        breakBefore: false,
      },
    ];
  });
  const firstCompany = companies[0];
  if (firstCompany && people.length > 0) firstCompany.breakBefore = true;
  return [...people, ...companies];
}

function printedName(anv: string, name: string): string {
  return anv.trim() || name.trim();
}

function catalogNote(catno: string): string | null {
  const trimmed = catno.trim();
  if (!trimmed || trimmed.toLowerCase() === "none") return null;
  return trimmed;
}

function trackPositions(tracks: readonly Track[]): Map<string, string> {
  const positions = new Map<string, string>();
  for (const track of tracks) {
    const title = track.title.trim();
    const position = track.position.trim();
    if (title && position && !positions.has(title)) positions.set(title, position);
  }
  return positions;
}

function trackNote(title: string | undefined, positions: Map<string, string>): string | null {
  const name = title?.trim() ?? "";
  if (!name) return null;
  const position = positions.get(name);
  return position ? `${position} ${name}` : name;
}
