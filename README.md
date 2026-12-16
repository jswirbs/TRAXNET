# TRAXNET

**Topological Release Adjacency eXploration Network Engine Toolkit** /s

AKA a graph-based music exploration tool. It maps and visualizes the networks connecting artists, labels, and releases.

Built for electronic music initially, where there are particularly dense and interesting network effects (many small labels with cross polination between them; collaborations, remixes, and compilations connecting artists within releases; frequent artist aliases, group membership, and label spin offs). I wanted a different, visual way to explore artists, labels, and releases and the connections between them, in order to better understand the scene and find new music, using human relationships and curation as the driving force.

It currently uses Discogs data dumps as the source data.

**Explore** mode starts from one or more seed nodes and displays related artists, labels, or releases. There is a "Connections" view showing direct connections to the seed(s) and a "Related" view, showing releated nodes (same type as the seed(s)) based on shared connections with the seed(s) -- this is a simple related "algorithm" based on human connection and curation, and the relationships and reasoning for a related node is explained transparently in the UI.

<img src="docs/explore-connections.png" alt="The neighborhood around one seed" width="540">

<img src="docs/explore-seeds.png" alt="Connections among several seeds in ring layout" width="540">

<img src="docs/explore-related.jpg" alt="Related artists ranked from a seed" width="540">

**Pathfinder** mode starts from two entities and finds a route between them (the shortest one, or a longer random-ish one). Releases along the route form a playlist for that path.

<img src="docs/pathfinder.png" alt="A path from one artist to another and its playlist" width="540">

## Running

You need Node, pnpm, and Docker.

The first time, install dependencies and copy the env file. The defaults match the Neo4j user started by Compose.

```bash
pnpm install
cp .env.example .env
```

Start the database and load a catalog, described in the two sections below. THe app plays a Discogs YouTube URL for a release if it has one, otherwise we search YouTube with [yt-dlp](https://github.com/yt-dlp/yt-dlp). Install it so the `yt-dlp` command is on your `PATH`:

```bash
brew install yt-dlp
```

Search hits are cached in `.cache/youtube-search.json`. If search starts failing, upgrade yt-dlp. *This is for personal, local use.*

The Discogs dump has no image elements. Covers and portraits are filled in from the Discogs API as an entity is shown. A full ingest copies those URLs aside and writes them back onto the new graph, so Discogs is not asked again for one already stored. A URL that fails to load is fetched once more. Set `DISCOGS_KEY` and `DISCOGS_SECRET` in `.env` (an application from the Discogs developer settings). A personal `DISCOGS_TOKEN` still works if the key is unset. Without either, the app still runs, just with no images.

After the first setup, each session is:

```bash
docker compose up -d
pnpm dev:api
pnpm dev:web
```

- Site: http://localhost:5173
- API: http://127.0.0.1:8787
- Neo4j Browser: http://localhost:7474 (`neo4j` / `discogs-graph`)

The API and the site each stay running in their own terminal. Neo4j stays up in the background. The API reads `NEO4J_URI` from `.env`, which defaults to `bolt://localhost:7687`.

## Neo4j

`docker compose up -d` starts Neo4j 5 and stores the graph in a Docker volume, so the data is still there the next time you start it. Bolt is published on port 7687 and Browser on port 7474. The user is `neo4j` and the password is `discogs-graph`.

The volume starts empty, so load a catalog before you expect search to return anything. Compose needs ports 7474 and 7687 free.

## Loading a catalog

A small fixture is enough to check that the app is wired up:

```bash
pnpm ingest --fixture
```

For a real monthly dump, follow [data/README.md](data/README.md). Once the three gzip files for one month are in `data/`:

```bash
pnpm ingest --data data
```

Ingest connects to whatever is listening on port 7687 and replaces the graph in that database. It keeps electronic releases whose styles are listed in `config/styles.txt`, plus releases on a label in `config/seed-labels.txt`. Artists and labels are loaded from their own dumps, so aliases and sublabels exist even when no kept release mentions them.

Run ingest again when you want to replace the catalog.

## Discogs notice

*This application uses Discogs’ API but is not affiliated with, sponsored or endorsed by Discogs. ‘Discogs’ is a trademark of Zink Media, LLC.*