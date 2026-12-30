# 6 Degrees of Kevin Bacon

A Next.js web game: connect two famous movies through the actors in them.

## Rules

- **Name actors, in any order.** An actor links to the start or target if they were in it, and to another actor if they have made a movie together. The line shows which movie. Join the start to the target to win.
- **Every actor you enter uses a guess**, connected or not. Entering someone already on the board is ignored.
- **The shortest path is guaranteed.** Par is the fewest actors that connect the two movies, counting every credit in the full set, so it can't be beaten.
- **There are always several optimal answers.** The result says whether yours was one, and lists the others if you're curious.
- **One hint per puzzle.** It gives the year and genres of a movie that links two actors in an optimal answer, never a name.

| | Shortest path | Well-known answers | Guesses | Points at par | Each extra guess | Hint |
| --- | --- | --- | --- | --- | --- | --- |
| Easy | 2 actors | 5 or more | 9 | 100 | -10 | -25 |
| Medium | 3 actors | 30 or more | 10 | 200 | -20 | -50 |
| Hard | 3 actors | 3 to 15 | 10 | 300 | -30 | -75 |

A well-known answer uses only the 1,000 most popular actors. There are about 232,000 possible Easy puzzles, 6,000 Medium and 1,450 Hard. Nothing asks for more than 3 actors, because hardly any two popular movies are further apart.

Drag the map to move it. Pinch, hold Ctrl and scroll, or use the buttons to zoom.

A loss scores 0. The total lasts until the page is reloaded. The levels and limits are constants at the end of `lib/types.ts`, and the scoring is in `lib/score.ts`.

## The full set and the starting pool

| | Decides | Contents |
| --- | --- | --- |
| **Full set** | Everything about a puzzle: search, what connects, the shortest path, optimal answers and hints | 12,378 US productions and co-productions of any year, animated ones included, and the 24,792 actors in them, from any country |
| **Starting pool** | Only which two movies a puzzle gives you | The 1,000 movies in the full set with the most IMDb votes, from any year, except animated ones |

So *Toy Story* can link two actors, but no puzzle starts from it. Documentaries are left out of both, because people appear in them as themselves, and so are actors with only one movie in the set.

The full set is `data/graph.json`. The pool is picked from it when the server starts, by the constants at the top of `lib/graph.ts`, so changing its size or what it leaves out needs no new data.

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
