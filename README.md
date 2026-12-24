# 6 Degrees of Kevin Bacon

A Next.js web game: connect two famous names through the movies people made together.

## Rules

- **People connect through movies.** Add any movie or person, in any order. A solid line joins a person to a movie they `ACTED IN`, `DIRECTED` or `COMPOSED FOR`. Join the start to the target with solid lines to win.
- **A dashed line is a hint.** It joins two people who worked together, without saying where. Name the movie to link them.
- **You get 9 guesses.** A guess with no line of either kind is a miss, and the 5th miss ends the game early. It stays on the board and can still be linked up later.
- **Your score is your guesses against par.** Par is the fewest that can solve the puzzle using every credit in the data, so it can be matched but never beaten.

| | Shape | Par |
| --- | --- | --- |
| Easy | Person to movie | 2 |
| Medium | Person to person | 3 |
| Hard | Person to movie | 4 |

Every puzzle has at least 3 shortest routes through well-known names. New Puzzle deals all three levels together.

The movies are US productions and co-productions from 1990 on; the people can be from anywhere. The only composers who can be links are John Williams, Hans Zimmer and Ludwig Göransson. Movies scored by others still appear.

The levels and limits are constants at the end of `lib/types.ts`.

## The two datasets

| | Used for | Contents |
| --- | --- | --- |
| `data/graph.json` | Search, checking guesses, par | Every connection we can find: IMDb's main credits plus Wikidata's fuller cast lists |
| `data/fair.json` | Starts, targets and the optimal path | The 500 best-known movies, the 250 best-known people, the 3 composers and every credit between them. Starts and targets are the top 120 live-action movies and 100 people |

"Best known" combines how many Wikipedia languages cover a name with IMDb votes. People only get votes from movies they direct or are billed in the first three for. The sizes are constants at the top of `scripts/build_graph.py`.

## Development

```bash
npm install
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm run build` | Production build |
| `npm run lint` | ESLint |
| `npm test` | Graph engine tests |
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
