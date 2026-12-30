"""Build the game's dataset from the raw IMDb files and Wikidata.

data/graph.json is the full set: US movies of any year, animated ones included,
everyone who acted in them, and the movies' genres. The starting pool, the
movies a puzzle may start from, is picked from it by lib/graph.ts.

See GraphFile in lib/types.ts for the format.

Usage: python scripts/build_graph.py [--refresh]

The slow scans of the raw files are reduced to a small cache of candidate rows
in raw_data/.cache/, so later runs take seconds. The cache is rebuilt when the
raw files or the candidate settings change, or with --refresh.
"""

import argparse
import gzip
import json
import multiprocessing
import os
import sys
import time
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

ACTING = {"actor", "actress"}
DOCUMENTARY = "Documentary"

INPUTS = {
    "ratings": "title.ratings.tsv.gz",
    "basics": "title.basics.tsv.gz",
    "principals": "title.principals.tsv.gz",
    "names": "name.basics.tsv.gz",
}
UNITED_STATES = "Q30"  # Wikidata ID, as used in wikidata.json.

CACHE_VERSION = 3  # Bump when the cached rows change shape or filtering.


# --- Raw file scans ---------------------------------------------------------


def scan_rows(path, header, wanted):
    """Yield the split rows whose first column is in `wanted` (a set of bytes).

    Works on bytes and splits off only the ID first: decoding and splitting
    every one of the ~100M lines would be far slower. IMDb files are unquoted,
    so a plain tab split is the correct parse.
    """
    with gzip.open(path, "rb") as file:
        columns = file.readline().decode("utf-8").rstrip("\r\n").split("\t")
        if columns != header.split():
            raise ValueError(f"{path}: unexpected header {columns}")
        for line in file:
            if line[: line.find(b"\t")] in wanted:
                yield line.decode("utf-8").rstrip("\r\n").split("\t")


def read_candidates(path, count):
    """Return {tconst: numVotes} for the `count` most-voted titles of any type."""
    with gzip.open(path, "rt", encoding="utf-8", newline="\n") as file:
        if next(file).split() != ["tconst", "averageRating", "numVotes"]:
            raise ValueError(f"{path}: unexpected header")
        votes = []
        for line in file:
            tconst, _, num_votes = line.rstrip("\r\n").split("\t")
            votes.append((-int(num_votes), tconst))
    votes.sort()
    return {tconst: -negative for negative, tconst in votes[:count]}


def scan_basics(path, wanted):
    """Return [tconst, title, year, genres] for non-adult movies with a year."""
    header = (
        "tconst titleType primaryTitle originalTitle isAdult "
        "startYear endYear runtimeMinutes genres"
    )
    return [
        [row[0], row[2], int(row[5]), row[8].split(",")]
        for row in scan_rows(path, header, wanted)
        if row[1] == "movie" and row[4] == "0" and row[5] != r"\N"
    ]


def scan_principals(path, wanted):
    """Return [tconst, ordering, nconst] for the acting credits."""
    header = "tconst ordering nconst category job characters"
    return [
        [row[0], int(row[1]), row[2]]
        for row in scan_rows(path, header, wanted)
        if row[3] in ACTING
    ]


def scan_names(path, wanted):
    """Return {nconst: name}."""
    header = "nconst primaryName birthYear deathYear primaryProfession knownForTitles"
    return {row[0]: row[1] for row in scan_rows(path, header, wanted)}


def load_candidates(raw_dir, candidate_count, refresh):
    """Return the filtered candidate rows, from the cache when it is current."""
    paths = {key: raw_dir / name for key, name in INPUTS.items()}
    fingerprint = {
        "version": CACHE_VERSION,
        "candidates": candidate_count,
        "inputs": {
            key: [path.stat().st_size, path.stat().st_mtime_ns]
            for key, path in paths.items()
        },
    }
    cache_path = raw_dir / ".cache" / "candidates.json"
    if not refresh and cache_path.exists():
        try:
            cached = json.loads(cache_path.read_text(encoding="utf-8"))
            if cached["fingerprint"] == fingerprint:
                print(f"Using cached candidate rows: {cache_path}")
                return cached["rows"]
        except (ValueError, KeyError, TypeError):
            pass  # An unreadable cache is simply rebuilt.

    print("Scanning raw files (a few minutes)...", flush=True)
    started = time.perf_counter()

    def log(stage):
        print(f"  {stage} done at {time.perf_counter() - started:.0f}s", flush=True)

    votes = read_candidates(paths["ratings"], candidate_count)
    log("ratings")
    wanted = {tconst.encode() for tconst in votes}
    with multiprocessing.Pool(2) as pool:
        basics_job = pool.apply_async(scan_basics, (paths["basics"], wanted))
        principals_job = pool.apply_async(
            scan_principals, (paths["principals"], wanted)
        )
        movies = basics_job.get()
        log("basics")
        credits = principals_job.get()
        log("principals")
    movie_ids = {row[0] for row in movies}
    credits = [row for row in credits if row[0] in movie_ids]
    people = {row[2].encode() for row in credits}
    names = scan_names(paths["names"], people)
    log("names")

    rows = {
        "votes": votes,
        "movies": movies,
        "credits": credits,
        "names": names,
    }
    cache_path.parent.mkdir(exist_ok=True)
    temporary = cache_path.with_suffix(".tmp")
    temporary.write_text(
        json.dumps({"fingerprint": fingerprint, "rows": rows}, ensure_ascii=False),
        encoding="utf-8",
        newline="\n",
    )
    os.replace(temporary, cache_path)
    return rows


def load_wikidata(raw_dir, movies):
    """Return (IDs of movies made in the US or co-produced there, casts)."""
    path = raw_dir / "wikidata.json"
    data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    countries = data.get("countries", {})
    if any(movie[0] not in countries for movie in movies):
        raise SystemExit(
            "Wikidata is missing: run scripts/fetch_wikidata.py, then this again"
        )
    us_movies = {t for t, ids in countries.items() if UNITED_STATES in ids}
    return us_movies, data["cast"]


def load_extra_names(raw_dir, wanted):
    """Return {nconst: name} for people only Wikidata credits.

    IDs that IMDb no longer lists are left out.
    """
    source = raw_dir / INPUTS["names"]
    stamp = [source.stat().st_size, source.stat().st_mtime_ns]
    cache_path = raw_dir / ".cache" / "extra_names.json"
    cached = {"stamp": None, "names": {}}
    if cache_path.exists():
        cached = json.loads(cache_path.read_text(encoding="utf-8"))
    if cached["stamp"] != stamp or not wanted <= set(cached["names"]):
        print(f"Looking up {len(wanted)} more names...", flush=True)
        found = scan_names(source, {nconst.encode() for nconst in wanted})
        cached = {"stamp": stamp, "names": {n: found.get(n) for n in wanted}}
        cache_path.write_text(
            json.dumps(cached, ensure_ascii=False), encoding="utf-8", newline="\n"
        )
    return {n: cached["names"][n] for n in wanted if cached["names"][n]}


# --- Graph construction -----------------------------------------------------


def id_key(imdb_id):
    """Sort IDs numerically: tt0099685 before tt10872600."""
    return imdb_id[:2], int(imdb_id[2:])


def connected_components(neighbours):
    """Return the components as sets, largest first."""
    components = []
    seen = set()
    for start in sorted(neighbours, key=id_key):
        if start in seen:
            continue
        component = {start}
        stack = [start]
        while stack:
            for other in neighbours[stack.pop()]:
                if other not in component:
                    component.add(other)
                    stack.append(other)
        seen |= component
        components.append(component)
    return sorted(components, key=len, reverse=True)


def prune_dead_ends(neighbours):
    """Repeatedly remove anything with fewer than two links, in place."""
    queue = [node for node in neighbours if len(neighbours[node]) < 2]
    while queue:
        node = queue.pop()
        for other in neighbours.pop(node, ()):
            neighbours[other].discard(node)
            if len(neighbours[other]) == 1:
                queue.append(other)


def link_up(casts):
    """Return {id: linked ids} for the main network, without dead ends."""
    neighbours = defaultdict(set)
    for tconst, cast in casts.items():
        for nconst in cast:
            neighbours[nconst].add(tconst)
            neighbours[tconst].add(nconst)
    prune_dead_ends(neighbours)
    kept = connected_components(neighbours)[0]
    return {node: neighbours[node] for node in kept}


def encode_links(ids, neighbours):
    """Return flat [movie index, actor index, ...] pairs."""
    index = {entity_id: i for i, entity_id in enumerate(ids)}
    links = []
    for tconst in ids:
        if tconst.startswith("tt"):
            for nconst in sorted(neighbours[tconst], key=id_key):
                links += [index[tconst], index[nconst]]
    return links


def build_complete(movies, votes, credits, cast, names):
    """Return the GraphFile dict."""
    casts = {t: {n for n in cast.get(t, ()) if n in names} for t in movies}
    for tconst, _, nconst in credits:
        if tconst in movies:
            casts[tconst].add(nconst)
    neighbours = link_up(casts)

    entities = []
    for entity_id, linked in neighbours.items():
        if entity_id in movies:
            entities.append(
                {
                    "id": entity_id,
                    "name": movies[entity_id][0],
                    "type": "movie",
                    "year": movies[entity_id][1],
                    "popularity": votes[entity_id],
                }
            )
        else:
            entities.append(
                {
                    "id": entity_id,
                    "name": names[entity_id],
                    "type": "person",
                    "popularity": sum(votes[t] for t in linked),
                }
            )
    entities.sort(key=lambda e: (e["type"], -e["popularity"], id_key(e["id"])))
    ids = [e["id"] for e in entities]
    return {
        "entities": entities,
        "links": encode_links(ids, neighbours),
        "genres": {i: movies[i][2] for i in ids if i in movies},
    }


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    path.write_text(text + "\n", encoding="utf-8", newline="\n")
    print(f"Wrote {path} ({path.stat().st_size / 1e6:.2f} MB)")


def print_summary(graph):
    entities = graph["entities"]
    movies = [e for e in entities if e["type"] == "movie"]
    print(
        f"\nFull set: {len(movies)} movies, "
        f"{len(entities) - len(movies)} actors, {len(graph['links']) // 2} credits"
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--raw-dir", type=Path, default=ROOT / "raw_data")
    parser.add_argument("--out-dir", type=Path, default=ROOT / "data")
    parser.add_argument(
        "--candidates", type=int, default=40000, help="most-voted titles to scan for"
    )
    parser.add_argument("--refresh", action="store_true", help="ignore the cache")
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")

    started = time.perf_counter()
    rows = load_candidates(args.raw_dir, args.candidates, args.refresh)
    us_movies, cast = load_wikidata(args.raw_dir, rows["movies"])
    votes, credits, names = rows["votes"], rows["credits"], rows["names"]
    # People appear in documentaries as themselves, which isn't acting.
    movies = {
        tconst: (title, year, genres)
        for tconst, title, year, genres in rows["movies"]
        if tconst in us_movies and DOCUMENTARY not in genres
    }
    extra = {n for t in movies for n in cast.get(t, ()) if n not in names}
    names |= load_extra_names(args.raw_dir, extra)

    graph = build_complete(movies, votes, credits, cast, names)
    print_summary(graph)
    write_json(args.out_dir / "graph.json", graph)
    print(f"Finished in {time.perf_counter() - started:.1f}s")


if __name__ == "__main__":
    main()
