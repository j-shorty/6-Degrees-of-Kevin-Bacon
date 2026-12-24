"""Look up candidate movies' countries and casts on Wikidata (CC0).

IMDb's free datasets have no production country and only about ten cast members
per movie. Run after build_graph.py has cached its candidates. Writes
raw_data/wikidata.json:
  countries  {tconst: [Wikidata country ID]} for every candidate
  cast       {tconst: [nconst]} for the US movies, voice cast included
  languages  {IMDb ID: number of Wikipedia languages and sister sites covering it}
             for the best-known movies and the people in them

Usage: python scripts/fetch_wikidata.py [--min-year 1990]
"""

import argparse
import csv
import http.client
import io
import json
import os
import re
import time
import urllib.parse
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

RAW = Path(__file__).resolve().parent.parent / "raw_data"
ENDPOINT = "https://query.wikidata.org/sparql"
UNITED_STATES = "Q30"
BATCH = 300
WORKERS = 4  # Wikidata allows five parallel queries per client.

COUNTRIES = "?film wdt:P495 ?value ."
# Cast members and voice actors, by their IMDb ID.
CAST = "?film wdt:P161|wdt:P725 ?person . ?person wdt:P345 ?value ."
LANGUAGES = "?film wikibase:sitelinks ?value ."
# Whose fame to measure: the most-voted movies, and people in two or more of them.
FAMOUS_MOVIES = 1000


def query(tconsts, pattern):
    """Return (tconst, value) pairs."""
    values = " ".join(f'"{t}"' for t in tconsts)
    sparql = (
        f"SELECT ?id ?value WHERE {{ VALUES ?id {{ {values} }} "
        f"?film wdt:P345 ?id . {pattern} }}"
    )
    request = urllib.request.Request(
        ENDPOINT,
        data=urllib.parse.urlencode({"query": sparql}).encode(),
        headers={
            "Accept": "text/csv",
            "User-Agent": "movie-graph-builder/1.0 (python-urllib)",
        },
    )
    for attempt in range(5):
        try:
            with urllib.request.urlopen(request, timeout=70) as response:
                text = response.read().decode("utf-8")
            header, *rows = csv.reader(io.StringIO(text))
            # A query that times out midway can end in error text, not rows.
            if header != ["id", "value"] or any(len(row) != 2 for row in rows):
                raise ValueError("incomplete response")
            return rows
        except (OSError, http.client.HTTPException, ValueError) as error:
            if attempt == 4:
                raise
            headers = getattr(error, "headers", None) or {}
            time.sleep(int(headers.get("Retry-After") or 5 * 2**attempt))


def look_up(tconsts, pattern, value_format):
    """Return {tconst: [value]}, with an empty list where nothing is recorded."""
    found = {t: set() for t in tconsts}
    batches = [tconsts[i : i + BATCH] for i in range(0, len(tconsts), BATCH)]
    with ThreadPoolExecutor(WORKERS) as pool:
        for rows in pool.map(lambda batch: query(batch, pattern), batches):
            for tconst, value in rows:
                value = value.rsplit("/", 1)[-1]
                if re.fullmatch(value_format, value):
                    found[tconst].add(value)
    return {t: sorted(values) for t, values in found.items()}


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--min-year", type=int, default=1990)
    args = parser.parse_args()

    cache = json.loads((RAW / ".cache" / "candidates.json").read_text(encoding="utf-8"))
    movies = [m[0] for m in cache["rows"]["movies"] if m[2] >= args.min_year]
    countries = look_up(movies, COUNTRIES, r"Q\d+")
    print(f"Countries for {sum(map(bool, countries.values()))} of {len(movies)} movies")
    us_movies = [t for t in movies if UNITED_STATES in countries[t]]
    cast = look_up(us_movies, CAST, r"nm\d+")
    print(f"Cast for {sum(map(bool, cast.values()))} of {len(us_movies)} US movies")

    votes = cache["rows"]["votes"]
    top = sorted(us_movies, key=lambda t: -votes[t])[:FAMOUS_MOVIES]
    movies_of = defaultdict(set)
    for tconst, _, nconst, _ in cache["rows"]["credits"]:
        movies_of[nconst].add(tconst)
    top_set = set(top)
    people = sorted(n for n, credits in movies_of.items() if len(credits & top_set) > 1)
    found = look_up(top + people, LANGUAGES, r"\d+")
    languages = {i: max(map(int, counts), default=0) for i, counts in found.items()}
    print(f"Languages for {sum(map(bool, languages.values()))} of {len(languages)} names")

    output = RAW / "wikidata.json"
    temporary = output.with_suffix(".tmp")
    temporary.write_text(
        json.dumps(
            {"countries": countries, "cast": cast, "languages": languages},
            sort_keys=True,
        ),
        encoding="utf-8",
    )
    os.replace(temporary, output)
    print(f"Wrote {output}")


if __name__ == "__main__":
    main()
