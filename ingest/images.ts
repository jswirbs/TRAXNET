import { closeDriver, waitForNeo4j } from "../shared/db.js";
import { discogsAuthorization } from "../server/discogsImage.js";
import {
  IMAGE_STAGES,
  DiscogsAuthError,
  type ImageStageKey,
  runImageBackfill,
} from "./imageBackfill.js";

const args = process.argv.slice(2);
const from = readFrom(args);
const limit = readNumber(args, "--limit");
const reserve = readNumber(args, "--reserve");
const all = args.includes("--all");

if (from === "invalid" || limit === "invalid" || reserve === "invalid") {
  console.error(usage());
  process.exitCode = 1;
} else if (!discogsAuthorization()) {
  console.error("Set DISCOGS_KEY and DISCOGS_SECRET in .env (or DISCOGS_TOKEN), then run pnpm fetch-images again.");
  process.exitCode = 1;
} else {
  const stop = new AbortController();
  process.on("SIGINT", () => {
    if (stop.signal.aborted) process.exit(1);
    console.log("\nStopping after the current Discogs request. Run pnpm fetch-images again to continue.");
    stop.abort();
  });
  try {
    await waitForNeo4j();
    const result = await runImageBackfill({
      from: from ?? undefined,
      limit: limit ?? undefined,
      reserve: reserve ?? undefined,
      catalog: !all,
      signal: stop.signal,
    });
    console.log(result.stopped ? "Stopped." : result.limited ? `Stopped after ${limit} Discogs requests.` : "Done.");
    for (const stage of IMAGE_STAGES) {
      const totals = result.totals[stage.key];
      if (totals.images === 0 && totals.misses === 0) continue;
      console.log(`  ${stage.noun.toLowerCase()}: ${totals.images.toLocaleString("en-US")} images, ${totals.misses.toLocaleString("en-US")} none`);
    }
    if (result.stopped || result.limited) console.log("Run pnpm fetch-images again to continue.");
  } catch (error) {
    if (error instanceof DiscogsAuthError) {
      console.error("Discogs rejected the credentials. Check DISCOGS_KEY and DISCOGS_SECRET in .env, then run pnpm fetch-images again.");
    } else {
      console.error(error instanceof Error ? error.message : error);
    }
    process.exitCode = 1;
  } finally {
    await closeDriver();
  }
}

function usage(): string {
  return `Usage: pnpm fetch-images [--all] [--from artists|labels|releases] [--limit N] [--reserve N]

Walks artists, then labels, then releases that have no image URL yet and asks Discogs for each one.
Artists and labels are limited to ones with a release in this catalog. Release covers are read from a label's
release list when that list is no bigger than one call per cover (up to 100 covers per request).
A row that already has an image is skipped. A row Discogs has already confirmed has no image is skipped too.
Stop with Ctrl-C. The next run continues. A full ingest writes saved URLs back, so those rows stay skipped.

--all      Include artists and labels that have no release in this catalog.
--from     Start at this stage. Earlier stages are left as they are.
--limit    Stop after this many Discogs requests.
--reserve  Requests each minute to leave spare for the app. Default 5. Use 0 to take the full limit.`;
}

function readFrom(argv: string[]): ImageStageKey | null | "invalid" {
  const index = argv.indexOf("--from");
  if (index < 0) return null;
  const value = argv[index + 1];
  if (value === "artists" || value === "labels" || value === "releases") return value;
  return "invalid";
}

function readNumber(argv: string[], flag: string): number | null | "invalid" {
  const index = argv.indexOf(flag);
  if (index < 0) return null;
  const value = Number(argv[index + 1]);
  if (!Number.isInteger(value) || value < 0) return "invalid";
  if (flag === "--limit" && value < 1) return "invalid";
  return value;
}
