"""Build the game's two datasets from the raw IMDb files and Wikidata.

data/graph.json  Every connection we can find, used to search and check guesses.
data/fair.json   The best-known movies and people, and every credit between them.
                 Used to make puzzles and show the best route.

See GraphFile and FairFile in lib/types.ts for the formats.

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
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# The only people who may be linked to a movie as its composer.
COMPOSERS = {
    "nm0002354": "John Williams",
    "nm0001877": "Hans Zimmer",
    "nm3234869": "Ludwig Göransson",
}

ACTED, DIRECTED, COMPOSED = "ACTED IN", "DIRECTED", "COMPOSED FOR"
ROLE_ORDER = (ACTED, DIRECTED, COMPOSED)
PRIMARY_ROLE = {ACTED: "actor", DIRECTED: "director", COMPOSED: "composer"}
CATEGORY_ROLE = {
    "actor": ACTED,
    "actress": ACTED,
    "director": DIRECTED,
    "composer": COMPOSED,
}

INPUTS = {
    "ratings": "title.ratings.tsv.gz",
    "basics": "title.basics.tsv.gz",
    "principals": "title.principals.tsv.gz",
    "names": "name.basics.tsv.gz",
}
UNITED_STATES = "Q30"  # Wikidata ID, as used in wikidata.json.

# The fair set, by fame. Starts and targets come from the very top of it.
FAMOUS_MOVIES = 1000  # Most-voted movies that fame is judged on.
KNOWN_MOVIES, KNOWN_PEOPLE = 500, 250
END_MOVIES, END_PEOPLE = 120, 100
BILLING_WEIGHTS = (1, 0.7, 0.4)  # Only the first three billed carry a movie.
DIRECTOR_WEIGHT = 0.7
BASE_VOTES = 300_000  # Lets people known mainly for small or older parts in.

CACHE_VERSION = 2  # Bump when the cached rows change shape or filtering.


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
    """Return ([tconst, title, year], animated IDs) for non-adult movies with a year."""
    header = (
        "tconst titleType primaryTitle originalTitle isAdult "
        "startYear endYear runtimeMinutes genres"
    )
    movies = [
        row
        for row in scan_rows(path, header, wanted)
        if row[1] == "movie" and row[4] == "0" and row[5] != r"\N"
    ]
    return (
        [[row[0], row[2], int(row[5])] for row in movies],
        [row[0] for row in movies if "Animation" in row[8].split(",")],
    )


def scan_principals(path, wanted):
    """Return [tconst, ordering, nconst, category] for the relevant categories."""
    header = "tconst ordering nconst category job characters"
    return [
        [row[0], int(row[1]), row[2], row[3]]
        for row in scan_rows(path, header, wanted)
        if row[3] in CATEGORY_ROLE
        and (row[3] != "composer" or row[2] in COMPOSERS)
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
        "composers": sorted(COMPOSERS),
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
        movies, animated = basics_job.get()
        log("basics")
        credits = principals_job.get()
        log("principals")
    movie_ids = {row[0] for row in movies}
    credits = [row for row in credits if row[0] in movie_ids]
    people = {row[2].encode() for row in credits} | {c.encode() for c in COMPOSERS}
    names = scan_names(paths["names"], people)
    log("names")

    rows = {
        "votes": votes,
        "movies": movies,
        "animated": animated,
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


def load_wikidata(raw_dir, movies, min_year):
    """Return (IDs of movies made in the US or co-produced there, casts, languages)."""
    path = raw_dir / "wikidata.json"
    data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    countries = data.get("countries", {})
    if "languages" not in data or any(
        year >= min_year and tconst not in countries for tconst, _, year in movies
    ):
        raise SystemExit(
            f"Wikidata is missing: run scripts/fetch_wikidata.py "
            f"--min-year {min_year}, then this again"
        )
    us_movies = {t for t, ids in countries.items() if UNITED_STATES in ids}
    return us_movies, data["cast"], data["languages"]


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


def link_up(roles):
    """Return {id: linked ids} for the main network, without dead ends."""
    neighbours = defaultdict(set)
    for nconst, tconst in roles:
        neighbours[nconst].add(tconst)
        neighbours[tconst].add(nconst)
    prune_dead_ends(neighbours)
    kept = connected_components(neighbours)[0]
    missing = [name for nconst, name in COMPOSERS.items() if nconst not in kept]
    if missing:
        raise SystemExit(f"Composers outside the main network: {missing}")
    return {node: neighbours[node] for node in kept}


def encode_links(ids, neighbours, roles):
    """Return flat [movie index, person index, role bits, ...] triplets."""
    index = {entity_id: i for i, entity_id in enumerate(ids)}
    links = []
    for tconst in ids:
        if tconst.startswith("tt"):
            for nconst in sorted(neighbours[tconst], key=id_key):
                bits = sum(
                    1 << i
                    for i, role in enumerate(ROLE_ORDER)
                    if role in roles[nconst, tconst]
                )
                links += [index[tconst], index[nconst], bits]
    return links


def build_complete(movies, votes, credits, cast, names):
    """Return (GraphFile dict, {id: linked ids})."""
    roles = defaultdict(set)  # (nconst, tconst) -> roles
    for tconst, _, nconst, category in credits:
        if tconst in movies:
            roles[nconst, tconst].add(CATEGORY_ROLE[category])
    for tconst in movies:
        for nconst in cast.get(tconst, ()):
            if nconst in names:
                roles[nconst, tconst].add(ACTED)
    neighbours = link_up(roles)

    entities = []
    for entity_id, linked in neighbours.items():
        if entity_id in movies:
            title, year = movies[entity_id]
            entities.append(
                {
                    "id": entity_id,
                    "name": title,
                    "type": "movie",
                    "year": year,
                    "popularity": votes[entity_id],
                }
            )
            continue
        counts = Counter(role for t in linked for role in roles[entity_id, t])
        # max() keeps the first of equals, so ties follow ROLE_ORDER.
        top_role = max(ROLE_ORDER, key=lambda role: counts[role])
        entities.append(
            {
                "id": entity_id,
                "name": names[entity_id],
                "type": "person",
                "primaryRole": (
                    "composer" if entity_id in COMPOSERS else PRIMARY_ROLE[top_role]
                ),
                "popularity": sum(votes[t] for t in linked),
            }
        )
    entities.sort(key=lambda e: (e["type"], -e["popularity"], id_key(e["id"])))
    links = encode_links([e["id"] for e in entities], neighbours, roles)
    return {"entities": entities, "links": links}, neighbours


def rank_by_fame(ranked, votes, credits, languages):
    """Return (movies, people), best known first.

    Fame is how many Wikipedia languages cover a name, scaled by how many people
    have seen their work. A person only gets credit for movies they lead or
    direct, so a busy supporting actor doesn't outrank a star.
    """
    top = set(ranked[:FAMOUS_MOVIES])
    billed = defaultdict(list)  # tconst -> distinct performers in billing order
    audience = Counter()
    # IMDb lists a performer once per character, so count people, not rows.
    for tconst, _, nconst, category in sorted(credits, key=lambda c: (c[0], c[1])):
        role = CATEGORY_ROLE[category]
        if tconst not in top or nconst in COMPOSERS:
            continue
        if role == ACTED and nconst not in billed[tconst]:
            billed[tconst].append(nconst)
        elif role == DIRECTED:
            audience[nconst] += votes[tconst] * DIRECTOR_WEIGHT
    for tconst, cast in billed.items():
        for nconst, weight in zip(cast, BILLING_WEIGHTS):
            audience[nconst] += votes[tconst] * weight

    fame = {t: languages.get(t, 0) * votes[t] ** 0.5 for t in top}
    fame |= {
        n: languages.get(n, 0) * (seen + BASE_VOTES) ** 0.5
        for n, seen in audience.items()
    }
    best = sorted(fame, key=lambda i: (-fame[i], id_key(i)))
    return (
        [i for i in best if i.startswith("tt")],
        [i for i in best if i.startswith("nm")],
    )


def build_fair(ranked, votes, credits, languages, animated, graph):
    """Return the FairFile dict: known names, best first, and all their credits.

    Animated movies can be guessed and can be on a route, but are never a
    start or target.
    """
    index = {e["id"]: i for i, e in enumerate(graph["entities"])}
    movies, people = (
        [i for i in names if i in index]
        for names in rank_by_fame(ranked, votes, credits, languages)
    )
    ids = movies[:KNOWN_MOVIES] + people[:KNOWN_PEOPLE] + sorted(COMPOSERS)
    place = {index[entity_id]: i for i, entity_id in enumerate(ids)}
    links = []
    flat = graph["links"]
    for movie, person, bits in zip(flat[::3], flat[1::3], flat[2::3]):
        if movie in place and person in place:
            links += [place[movie], place[person], bits]
    return {
        "ids": ids,
        "links": links,
        "ends": [m for m in movies if m not in animated][:END_MOVIES]
        + people[:END_PEOPLE],
    }


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    path.write_text(text + "\n", encoding="utf-8", newline="\n")
    print(f"Wrote {path} ({path.stat().st_size / 1e6:.2f} MB)")


def print_summary(graph, fair, ranked, titles):
    entities = graph["entities"]
    movies = [e for e in entities if e["type"] == "movie"]
    people = [e for e in entities if e["type"] == "person"]
    print(
        f"\nComplete: {len(movies)} movies, {len(people)} people, "
        f"{len(graph['links']) // 3} links"
    )
    print("  Primary roles:", dict(Counter(p["primaryRole"] for p in people)))
    kept = {m["id"] for m in movies}
    dropped = [titles[t][0] for t in ranked if t not in kept]
    print(f"  {len(dropped)} movies are dead ends, such as: {', '.join(dropped[:10])}")
    fair_movies = sum(i.startswith("tt") for i in fair["ids"])
    print(
        f"Fair: {fair_movies} movies, {len(fair['ids']) - fair_movies} people, "
        f"{len(fair['links']) // 3} links, {len(fair['ends'])} possible ends"
    )
    names = {e["id"]: e["name"] for e in entities}
    print("Starts and targets:", ", ".join(names[i] for i in fair["ends"]))


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--raw-dir", type=Path, default=ROOT / "raw_data")
    parser.add_argument("--out-dir", type=Path, default=ROOT / "data")
    parser.add_argument(
        "--min-year", type=int, default=1990, help="earliest release year"
    )
    parser.add_argument(
        "--candidates", type=int, default=40000, help="most-voted titles to scan for"
    )
    parser.add_argument("--refresh", action="store_true", help="ignore the cache")
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")

    started = time.perf_counter()
    rows = load_candidates(args.raw_dir, args.candidates, args.refresh)
    us_movies, cast, languages = load_wikidata(args.raw_dir, rows["movies"], args.min_year)
    votes, credits, names = rows["votes"], rows["credits"], rows["names"]
    for nconst, expected in COMPOSERS.items():
        if names.get(nconst) != expected:
            raise SystemExit(
                f"{nconst} should be {expected}, found {names.get(nconst)}"
            )
    movies = {
        tconst: (title, year)
        for tconst, title, year in rows["movies"]
        if year >= args.min_year and tconst in us_movies
    }
    ranked = sorted(movies, key=lambda t: (-votes[t], id_key(t)))
    extra = {n for t in movies for n in cast.get(t, ()) if n not in names}
    names |= load_extra_names(args.raw_dir, extra)

    graph, neighbours = build_complete(movies, votes, credits, cast, names)
    fair = build_fair(
        ranked, votes, credits, languages, set(rows["animated"]), graph
    )
    print_summary(graph, fair, ranked, movies)
    write_json(args.out_dir / "graph.json", graph)
    write_json(args.out_dir / "fair.json", fair)
    print(f"Finished in {time.perf_counter() - started:.1f}s")


if __name__ == "__main__":
    main()
