# 6 Degrees of Kevin Bacon

A Next.js web game: connect two famous movies through the actors in them.

## Rules

- **Name actors, in any order.** An actor links to the start or target if they were in it, and to another actor if they have made a movie together. The line shows which movie. Join the start to the target to win.
- **You get 9 guesses.** Every actor you enter uses one, connected or not. Entering someone already on the board is ignored.
- **Par is always 2.** No single actor was in both movies, and at least two pairs of well-known actors join them. The optimal path uses main parts, never cameos.
- **One hint per puzzle.** It gives the year and genres of the movie in the middle of the optimal path, never a name.

| | Pairs of well-known actors that work | Points at par | Each extra guess | Hint |
| --- | --- | --- | --- | --- |
| Easy | 5 or more | 100 | -10 | -25 |
| Medium | 3 or 4 | 200 | -20 | -50 |
| Hard | 2 | 300 | -30 | -75 |

A loss scores 0. The total lasts until the page is reloaded. The levels and limits are constants at the end of `lib/types.ts`, and the scoring is in `lib/score.ts`.

## The two datasets

| | Used for | Contents |
| --- | --- | --- |
| `data/graph.json` | Search and checking guesses | The complete set: US productions and co-productions of any year, animated ones included, and everyone who acted in them, from any country |
| `data/fair.json` | Starts, targets, optimal paths and hints | The fair set: the 500 best-known live-action movies from 1990 on and the 300 best-known actors. Starts and targets are the top 120 movies |

So *The Shining* or *Toy Story* can link two actors, but no puzzle needs them. Documentaries are left out, because people appear in them as themselves, and so are actors with only one movie in the set.

"Best known" combines how many Wikipedia languages cover a name with IMDb votes. Actors only get votes from movies they are billed in the first three for. The sizes are constants at the top of `scripts/build_graph.py`.

## Development

```bash
npm install
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm run build` | Production build |
| `npm run lint` | ESLint |
| `npm test` | Engine, scoring, board and API tests |
| `npm run smoke` | End-to-end API checks against a running server (`BASE_URL`, default `http://localhost:3000`) |

## Rebuilding the data

The data files are committed, so you only need this to refresh them. Download `title.basics`, `title.ratings`, `title.principals` and `name.basics` (`.tsv.gz`) from [IMDb's datasets](https://datasets.imdbws.com/) into `raw_data/` (git-ignored), then run:

```bash
python scripts/build_graph.py      # first run caches candidates, then asks for Wikidata
python scripts/fetch_wikidata.py   # countries, casts and Wikipedia languages
python scripts/build_graph.py
python scripts/verify_graph.py
```

## Deploying

Import the repository in Vercel. It needs no environment variables, database or extra settings.

## Data

Countries of origin, extra cast credits and Wikipedia language counts come from [Wikidata](https://www.wikidata.org) (CC0). Information courtesy of IMDb (https://www.imdb.com). Used with permission. IMDb's datasets are for personal and non-commercial use; check [their terms](https://developer.imdb.com/non-commercial-datasets/) before publishing or monetising this.
