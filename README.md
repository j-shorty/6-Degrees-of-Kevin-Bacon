# 6 Degrees of Kevin Bacon

A Next.js web game: connect famous movies through the actors in them.

## Rules

- **Name actors, in any order.** An actor links to a movie on the board if they were in it, and to another actor if they have made a movie together. The line shows which movie. Join every movie to win.
- **Every actor you enter uses a guess**, connected or not. Entering someone already on the board is ignored.
- **Par is the number of movies.** No actor was in two of them, so each needs one of its own. Every puzzle can be solved at par with well-known actors in main parts, never cameos.
- **There are usually many optimal answers.** The result says whether yours was one, and lists the other well-known ones if you're curious.
- **One hint per puzzle.** It gives the year and genres of a movie that links two actors in an optimal answer, never a name.

| | Movies to connect (par) | Guesses | Points at par | Each extra guess | Hint |
| --- | --- | --- | --- | --- | --- |
| Easy | 2 | 9 | 100 | -10 | -25 |
| Medium | 4 | 11 | 200 | -20 | -50 |
| Hard | 6 | 13 | 300 | -30 | -75 |

More movies, and not movies further apart, is what makes a puzzle hard: almost any two famous movies are only two actors apart.

Drag the map to move it. Pinch, hold Ctrl and scroll, or use the buttons to zoom.

A loss scores 0. The total lasts until the page is reloaded. The levels and limits are constants at the end of `lib/types.ts`, and the scoring is in `lib/score.ts`.

## The two datasets

| | Used for | Contents |
| --- | --- | --- |
| `data/graph.json` | Search and checking guesses | The complete set: US productions and co-productions of any year, animated ones included, and everyone who acted in them, from any country |
| `data/fair.json` | Puzzles, optimal answers and hints | The fair set: the 500 best-known live-action movies from 1990 on and the 300 best-known actors. Puzzles connect the top 120 movies |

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
