"""Check data/graph.json and data/fair.json against their rules and the sources.

Usage: python scripts/verify_graph.py

Exits non-zero if any check fails. Deliberately shares no code with
build_graph.py, so a mistake there cannot hide itself here.
"""

import argparse
import gzip
import json
import multiprocessing
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

COMPOSER_IDS = {"nm0002354", "nm0001877", "nm3234869"}
PERSON_ROLES = {"actor", "director", "composer"}
FIELDS = {
    "movie": {"id", "name", "type", "year", "popularity"},
    "person": {"id", "name", "type", "primaryRole", "popularity"},
}
ID_PREFIX = {"movie": "tt", "person": "nm"}
MIN_YEAR = 1990
MAX_BYTES = 10_000_000
FAIR_MOVIES, FAIR_PEOPLE = 500, 253  # The people include the 3 composers.
END_MOVIES, END_PEOPLE = 120, 100
TOP_MOVIES = 1000
MIN_END_LANGUAGES = 45
COMPOSED = 4

# Real connections that players reported as missing.
MUST_LINK = [
    ("Channing Tatum", "nm1475594", "Deadpool & Wolverine", "tt6263850"),
    ("Leonardo DiCaprio", "nm0000138", "This Boy's Life", "tt0108330"),
    ("Leonardo DiCaprio", "nm0000138", "Marvin's Room", "tt0116999"),
    ("Leonardo DiCaprio", "nm0000138", "Killers of the Flower Moon", "tt5537002"),
    ("Robert De Niro", "nm0000134", "This Boy's Life", "tt0108330"),
    ("Robert De Niro", "nm0000134", "Marvin's Room", "tt0116999"),
    ("Robert De Niro", "nm0000134", "Killers of the Flower Moon", "tt5537002"),
    ("Robert De Niro", "nm0000134", "The Good Shepherd", "tt0343737"),
    ("Matt Damon", "nm0000354", "The Good Shepherd", "tt0343737"),
    ("Robert De Niro", "nm0000134", "Heat", "tt0113277"),
]


def read_raw_titles(path, wanted):
    """Return {tconst: [titleType, primaryTitle, isAdult, startYear, genres]}."""
    found = {}
    with gzip.open(path, "rb") as file:
        for line in file:
            tconst, rest = line.split(b"\t", 1)
            if tconst in wanted:
                fields = rest.decode("utf-8").split("\t")
                found[tconst.decode()] = [
                    *(fields[0], fields[1], fields[3], fields[4]),
                    fields[7].strip().split(","),
                ]
    return found


def is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


def check_entities(entities):
    problems = []
    seen = set()
    for e in entities:
        kind = e.get("type")
        if kind not in FIELDS or set(e) != FIELDS[kind]:
            problems.append(f"wrong type or fields: {e}")
            continue
        entity_id = e["id"]
        if not entity_id.startswith(ID_PREFIX[kind]) or not entity_id[2:].isdigit():
            problems.append(f"bad id: {e}")
        if entity_id in seen:
            problems.append(f"duplicate entity: {entity_id}")
        seen.add(entity_id)
        if not isinstance(e["name"], str) or e["name"].strip() in ("", r"\N"):
            problems.append(f"bad name: {e}")
        if not is_int(e["popularity"]) or e["popularity"] <= 0:
            problems.append(f"bad popularity: {e}")
        if kind == "movie" and not (
            is_int(e["year"]) and MIN_YEAR <= e["year"] < 2100
        ):
            problems.append(f"bad year: {e}")
        if kind == "person" and e["primaryRole"] not in PERSON_ROLES:
            problems.append(f"bad primaryRole: {e}")
    return problems


def decode(ids, links):
    """Return ({(movie, person): role bits}, problems)."""
    if len(links) % 3 or not all(map(is_int, links)):
        return {}, ["links are not whole triplets of integers"]
    problems = []
    decoded = {}
    for i in range(0, len(links), 3):
        movie, person, roles = links[i : i + 3]
        if not (0 <= movie < len(ids) and 0 <= person < len(ids)):
            problems.append(f"index out of range: {links[i : i + 3]}")
            continue
        pair = ids[movie], ids[person]
        if pair[0][:2] != "tt" or pair[1][:2] != "nm":
            problems.append(f"not movie-person: {pair}")
        if pair in decoded:
            problems.append(f"duplicate link: {pair}")
        if not 1 <= roles <= 7:
            problems.append(f"bad roles: {pair} {roles}")
        decoded[pair] = roles
    return decoded, problems


def neighbours_of(links):
    neighbours = defaultdict(set)
    for movie, person in links:
        neighbours[movie].add(person)
        neighbours[person].add(movie)
    return neighbours


def check_network(ids, links):
    """No dead ends, and everything in one network."""
    neighbours = neighbours_of(links)
    problems = [f"dead end: {i}" for i in ids if len(neighbours[i]) < 2]
    reached = set()
    frontier = {ids[0]}
    while frontier:
        reached |= frontier
        frontier = {n for i in frontier for n in neighbours[i]} - reached
    if len(reached) != len(ids):
        problems.append(f"reached {len(reached)} of {len(ids)}")
    return problems


def check_composers(entities, links):
    composing = {person for (_, person), roles in links.items() if roles & COMPOSED}
    labelled = {e["id"] for e in entities if e.get("primaryRole") == "composer"}
    return [
        f"{what}: {sorted(found)[:5]}"
        for what, found in (("composer links", composing), ("labels", labelled))
        if found != COMPOSER_IDS
    ]


def check_popularity(entities, links):
    votes = {e["id"]: e["popularity"] for e in entities if e["type"] == "movie"}
    totals = defaultdict(int)
    for movie, person in links:
        totals[person] += votes[movie]
    return [
        f"popularity is not the sum of movie votes: {e['name']}"
        for e in entities
        if e["type"] == "person" and totals[e["id"]] != e["popularity"]
    ]


def check_reported(entities, links):
    names = {e["id"]: e["name"] for e in entities}
    return [
        f"{person} is not linked to {movie}"
        for person, nconst, movie, tconst in MUST_LINK
        if (tconst, nconst) not in links
        or (names[nconst], names[tconst]) != (person, movie)
    ]


def check_wikidata(entities, wikidata):
    return [
        f"not a US movie: {e['name']} ({e['id']})"
        for e in entities
        if e["type"] == "movie" and "Q30" not in wikidata["countries"].get(e["id"], [])
    ]


def check_cast_included(entities, links, wikidata):
    """Every Wikidata credit between two entities in the set is a link."""
    ids = {e["id"] for e in entities}
    return [
        f"missing cast link: {movie} {person}"
        for movie in ids
        for person in wikidata["cast"].get(movie, ())
        if person in ids and (movie, person) not in links
    ]


def check_fair(entities, links, fair, fair_links, languages):
    ids, ends = fair["ids"], fair["ends"]
    popularity = {e["id"]: e["popularity"] for e in entities}
    ranked = sorted((i for i in popularity if i[:2] == "tt"), key=lambda i: -popularity[i])
    top = set(ranked[:TOP_MOVIES])
    known = set(ids)
    every_credit = {
        pair: roles for pair, roles in links.items() if known.issuperset(pair)
    }
    problems = []
    if fair_links != every_credit:
        problems.append("fair links are not exactly the credits between fair names")
    if len(known) != len(ids) or not COMPOSER_IDS <= known <= set(popularity):
        problems.append("fair ids are repeated, unknown or missing a composer")
    if len(set(ends)) != len(ends) or not set(ends) <= known - COMPOSER_IDS:
        problems.append("ends are repeated, composers or outside the fair set")
    for label, group, sizes in (
        ("fair", ids, (FAIR_MOVIES, FAIR_PEOPLE)),
        ("ends", ends, (END_MOVIES, END_PEOPLE)),
    ):
        movies = sum(i[:2] == "tt" for i in group)
        if (movies, len(group) - movies) != sizes:
            problems.append(f"{label}: {movies} movies, {len(group) - movies} people")
    problems += [f"not a top movie: {i}" for i in ids if i[:2] == "tt" and i not in top]
    problems += [
        f"end in only {languages.get(i, 0)} languages: {i}"
        for i in ends
        if languages.get(i, 0) < MIN_END_LANGUAGES
    ]
    return problems


def check_raw_titles(entities, raw):
    problems = []
    for e in entities:
        if e["type"] == "movie":
            expected = ["movie", e["name"], "0", str(e["year"])]
            if raw.get(e["id"], [])[:4] != expected:
                problems.append(f"{e['id']}: {expected}, raw {raw.get(e['id'])}")
    return problems


def check_animation(ends, raw):
    return [f"{i}: {raw[i][1]}" for i in ends if i in raw and "Animation" in raw[i][4]]


def report(label, problems):
    print(f"{'FAIL' if problems else 'ok  '}  {label}", flush=True)
    for problem in problems[:10]:
        print(f"        {problem}")
    if len(problems) > 10:
        print(f"        ... and {len(problems) - 10} more")
    return not problems


def check_files(graph, fair, wikidata, sizes):
    entities = graph["entities"]
    if not report("entities are well formed, movies from 1990 on", check_entities(entities)):
        return False
    ids = [e["id"] for e in entities]
    links, problems = decode(ids, graph["links"])
    fair_links, fair_problems = decode(fair["ids"], fair["links"])
    # The later checks rely on the links making sense.
    if not all(
        [
            report("complete links join a movie to a person, once", problems),
            report("fair links join a movie to a person, once", fair_problems),
        ]
    ):
        return False
    return all(
        [
            report("complete set: no dead ends, one network", check_network(ids, links)),
            report("exactly the 3 allowed composers", check_composers(entities, links)),
            report("popularity adds up", check_popularity(entities, links)),
            report("reported connections exist", check_reported(entities, links)),
            report("every movie is a US production or co-production", check_wikidata(entities, wikidata)),
            report("every known cast credit is linked", check_cast_included(entities, links, wikidata)),
            report("fair set: right sizes, top movies, every credit, widely known ends", check_fair(entities, links, fair, fair_links, wikidata["languages"])),
            report("files are under 10 MB", [f"{s} bytes" for s in sizes if s >= MAX_BYTES]),
        ]
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--data-dir", type=Path, default=ROOT / "data")
    parser.add_argument("--raw-dir", type=Path, default=ROOT / "raw_data")
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")

    def load(path):
        return json.loads(path.read_text(encoding="utf-8"))

    paths = [args.data_dir / "graph.json", args.data_dir / "fair.json"]
    graph, fair = map(load, paths)
    wanted = {str(e.get("id")).encode() for e in graph["entities"]}
    with multiprocessing.Pool(1) as pool:
        scan = pool.apply_async(
            read_raw_titles, (args.raw_dir / "title.basics.tsv.gz", wanted)
        )
        passed = check_files(
            graph,
            fair,
            load(args.raw_dir / "wikidata.json"),
            [path.stat().st_size for path in paths],
        )
        if passed:
            raw = scan.get()
            passed = all(
                [
                    report(
                        'every movie is a non-adult titleType "movie" in the raw data, '
                        "same title and year",
                        check_raw_titles(graph["entities"], raw),
                    ),
                    report("no start or target is animated", check_animation(fair["ends"], raw)),
                ]
            )

    print("PASSED" if passed else "FAILED")
    sys.exit(0 if passed else 1)


if __name__ == "__main__":
    main()
