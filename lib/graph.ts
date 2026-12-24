/**
 * Graph engine. Server only: importing this module bundles the datasets,
 * so client components should import from lib/types.ts instead.
 *
 * The complete set decides what connects. The fair set, a small part of it
 * with well-known names only, supplies the puzzles and the routes we show.
 */
import fairJson from "@/data/fair.json";
import graphJson from "@/data/graph.json";
import {
  DIFFICULTIES,
  LEVELS,
  MIN_ROUTES,
  type Adjacency,
  type BoardLink,
  type Difficulty,
  type Edge,
  type Entity,
  type EntityType,
  type FairData,
  type FairFile,
  type GraphData,
  type GraphFile,
  type PathResponse,
  type Puzzle,
  type PuzzleSet,
  type Role,
  type SearchResult,
} from "./types";

/** Starts whose targets are pooled for each puzzle. */
const POOLED_STARTS = 3;

/** In the order of their bits in the data files. */
const ROLES: readonly Role[] = ["ACTED IN", "DIRECTED", "COMPOSED FOR"];

export interface Graph {
  readonly entities: readonly Entity[];
  getEntity(id: string): Entity | undefined;
  /** Credits in the complete set. */
  getNeighbors(id: string): readonly Edge[];
  /** The credit linking a person and a movie, or undefined when they share none. */
  getEdge(from: string, to: string): Edge | undefined;
  /** A shared credit, or a hint for two people with a movie in common. */
  getBoardLink(from: string, to: string): BoardLink | null;
  /** The best-known shortest route through the fair set, or null if there is none. */
  bestRoute(from: string, to: string): PathResponse | null;
  search(query: string, type?: EntityType, limit?: number): SearchResult[];
  /** `random` must return values in [0, 1), like Math.random. */
  generatePuzzleSet(random?: () => number): PuzzleSet;
}

// Letters that Unicode decomposition does not reduce to ASCII.
const SPECIAL_LETTERS: ReadonlyMap<string, string> = new Map([
  ["ø", "o"],
  ["ł", "l"],
  ["æ", "ae"],
  ["œ", "oe"],
  ["ß", "ss"],
  ["đ", "d"],
  ["ð", "d"],
  ["þ", "th"],
  ["ı", "i"],
]);

/** Lowercase, unaccented words separated by single spaces. */
export function normalizeName(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[øłæœßđðþı]/g, (letter) => SPECIAL_LETTERS.get(letter) ?? letter)
    .replace(/['’‘ʼ`´]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

interface SearchEntry {
  entity: Entity;
  name: string;
  /** `name` without spaces, so "spiderman" finds "Spider-Man". */
  compact: string;
}

/** 0 exact, 1 name prefix, 2 word prefix, 3 substring, -1 no match. */
function matchRank(entry: SearchEntry, query: string, compactQuery: string): number {
  if (entry.name === query || entry.compact === compactQuery) return 0;
  if (entry.name.startsWith(query)) return 1;
  const singleWord = query === compactQuery;
  if (singleWord && entry.compact.startsWith(compactQuery)) return 1;
  if (entry.name.includes(` ${query}`)) return 2;
  if (entry.name.includes(query)) return 3;
  // Matches across word breaks are only meaningful for longer queries.
  if (compactQuery.length >= 3 && entry.compact.includes(compactQuery)) return 3;
  return -1;
}

function byPopularity(a: Entity, b: Entity): number {
  return b.popularity - a.popularity || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/** Turns the data files' flat triplets into edges in both directions. */
export function decodeLinks(ids: readonly string[], links: readonly number[]): Adjacency {
  const adjacency: Adjacency = Object.fromEntries(ids.map((id) => [id, []]));
  for (let i = 0; i < links.length; i += 3) {
    const [movie, person] = [ids[links[i]], ids[links[i + 1]]];
    const roles = ROLES.filter((_, bit) => links[i + 2] & (1 << bit));
    adjacency[movie].push({ to: person, roles });
    adjacency[person].push({ to: movie, roles });
  }
  return adjacency;
}

/** Lookups and shortest routes over one set of links. */
function createNetwork(adjacency: Adjacency) {
  const edgesById = new Map(
    Object.entries(adjacency).map(([id, edges]) => [id, new Map(edges.map((edge) => [edge.to, edge]))]),
  );
  const edgeLists = new Map(Object.entries(adjacency));

  function neighbors(id: string): readonly Edge[] {
    return edgeLists.get(id) ?? [];
  }

  function edge(from: string, to: string): Edge | undefined {
    return edgesById.get(from)?.get(to);
  }

  /**
   * BFS from `start`: how many steps away everything is, up to a limit, and how
   * many different shortest routes lead there.
   */
  function survey(start: string, maxDistance: number) {
    const distances = new Map([[start, 0]]);
    const routes = new Map([[start, 1]]);
    let level = [start];
    for (let distance = 1; distance <= maxDistance && level.length > 0; distance++) {
      const nextLevel: string[] = [];
      for (const id of level) {
        for (const { to } of neighbors(id)) {
          if (!distances.has(to)) {
            distances.set(to, distance);
            nextLevel.push(to);
          }
          if (distances.get(to) === distance) {
            routes.set(to, (routes.get(to) ?? 0) + routes.get(id)!);
          }
        }
      }
      level = nextLevel;
    }
    return { distances, routes };
  }

  /** Bidirectional BFS. The number of steps between two ids, or null if they are apart. */
  function distance(from: string, to: string): number | null {
    if (!edgeLists.has(from) || !edgeLists.has(to)) return null;
    if (from === to) return 0;
    const seen = [new Set([from]), new Set([to])];
    const levels = [[from], [to]];
    for (let steps = 1; levels[0].length > 0 && levels[1].length > 0; steps++) {
      const side = levels[0].length <= levels[1].length ? 0 : 1;
      const nextLevel: string[] = [];
      for (const id of levels[side]) {
        for (const { to: next } of neighbors(id)) {
          // The sides had not met before this level, so any meeting is a shortest one.
          if (seen[1 - side].has(next)) return steps;
          if (seen[side].has(next)) continue;
          seen[side].add(next);
          nextLevel.push(next);
        }
      }
      levels[side] = nextLevel;
    }
    return null;
  }

  return { neighbors, edge, distance, survey };
}

/** `fair` defaults to everything, which suits small test graphs. */
export function createGraph(
  data: GraphData,
  fair: FairData = {
    ids: data.entities.map(({ id }) => id),
    adjacency: data.adjacency,
    ends: data.entities.map(({ id }) => id),
  },
): Graph {
  const entityById = new Map(data.entities.map((entity) => [entity.id, entity]));
  for (const adjacency of [data.adjacency, fair.adjacency]) {
    for (const [id, edges] of Object.entries(adjacency)) {
      for (const endpoint of [id, ...edges.map((edge) => edge.to)]) {
        if (!entityById.has(endpoint)) {
          throw new Error(`Graph data has an edge on unknown entity "${endpoint}"`);
        }
      }
    }
  }
  const complete = createNetwork(data.adjacency);
  const known = createNetwork(fair.adjacency);
  const getNeighbors = complete.neighbors;

  const searchEntries: SearchEntry[] = [...data.entities].sort(byPopularity).map((entity) => {
    const name = normalizeName(entity.name);
    return { entity, name, compact: name.replaceAll(" ", "") };
  });

  const nameCounts = new Map<string, number>();
  for (const { entity, name } of searchEntries) {
    if (entity.type === "person") nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  }

  const ends = fair.ends.map((id) => entityById.get(id)!);

  /** 0 for the best-known name of its type, up to 1 for the least known in the fair set. */
  const obscurity = new Map<string, number>();
  for (const type of ["movie", "person"] as const) {
    const ranked = fair.ids.filter((id) => entityById.get(id)?.type === type);
    ranked.forEach((id, index) => obscurity.set(id, index / ranked.length));
  }

  function getEntity(id: string): Entity | undefined {
    return entityById.get(id);
  }

  function getBoardLink(from: string, to: string): BoardLink | null {
    const credit = complete.edge(from, to);
    if (credit) return { from, to, roles: credit.roles };
    const bothPeople =
      entityById.get(from)?.type === "person" && entityById.get(to)?.type === "person";
    const shareMovie =
      bothPeople && getNeighbors(from).some((edge) => complete.edge(to, edge.to) !== undefined);
    return shareMovie ? { from, to, roles: [] } : null;
  }

  function bestRoute(from: string, to: string): PathResponse | null {
    const length = known.distance(from, to);
    if (length === null) return null;
    const { distances: remaining, routes } = known.survey(to, length);
    // Walk every shortest route level by level, keeping the best-known way to each name.
    let level = new Map([[from, { cost: 0, ids: [from] }]]);
    for (let left = length - 1; left >= 0; left--) {
      const next: typeof level = new Map();
      for (const [id, { cost, ids }] of level) {
        for (const { to: neighbor } of known.neighbors(id)) {
          if (remaining.get(neighbor) !== left) continue;
          const total = cost + obscurity.get(neighbor)!;
          const best = next.get(neighbor);
          if (!best || total < best.cost) next.set(neighbor, { cost: total, ids: [...ids, neighbor] });
        }
      }
      level = next;
    }
    const ids = level.get(to)!.ids;
    return {
      path: ids.map((id, index) => ({
        entity: entityById.get(id)!,
        rolesFromPrevious: index === 0 ? null : known.edge(ids[index - 1], id)!.roles,
      })),
      routes: routes.get(from)!,
    };
  }

  function search(query: string, type?: EntityType, limit = 10): SearchResult[] {
    const normalized = normalizeName(query);
    if (normalized === "") return [];
    const compactQuery = normalized.replaceAll(" ", "");
    // Entries are already in popularity order, so each rank's bucket is too.
    const buckets: Entity[][] = [[], [], [], []];
    for (const entry of searchEntries) {
      if (type !== undefined && entry.entity.type !== type) continue;
      const rank = matchRank(entry, normalized, compactQuery);
      if (rank >= 0) buckets[rank].push(entry.entity);
    }
    return buckets.flat().slice(0, limit).map((entity) => {
      if (entity.type === "movie" || nameCounts.get(normalizeName(entity.name)) === 1) return entity;
      const movies = getNeighbors(entity.id).map(({ to }) => entityById.get(to)!);
      return { ...entity, knownFor: movies.sort(byPopularity)[0]?.name };
    });
  }

  const knownTargets = new Map<string, Entity[]>();

  /** Every end that makes a fair puzzle of this difficulty with `start`. */
  function targetsFor(start: Entity, difficulty: Difficulty): Entity[] {
    const key = `${difficulty} ${start.id}`;
    const targets = knownTargets.get(key) ?? findTargets(start, difficulty);
    knownTargets.set(key, targets);
    return targets;
  }

  function findTargets(start: Entity, difficulty: Difficulty): Entity[] {
    const { par, target } = LEVELS[difficulty];
    const steps = par + 1;
    const wellKnown = known.survey(start.id, steps);
    // Par has to be unbeatable, so no route through any credit may be shorter.
    const tooClose = complete.survey(start.id, steps - 1).distances;
    return ends.filter(
      ({ id, type }) =>
        type === target &&
        wellKnown.distances.get(id) === steps &&
        wellKnown.routes.get(id)! >= MIN_ROUTES &&
        !tooClose.has(id),
    );
  }

  function generatePuzzleSet(random: () => number = Math.random): PuzzleSet {
    const used = new Set<string>();
    const generate = (difficulty: Difficulty): Puzzle => {
      const level = LEVELS[difficulty];
      const isFree = ({ id }: Entity) => !used.has(id);
      const starts = ends.filter(({ type }) => type === level.start).filter(isFree);
      // Pooled, so that a start with only a few targets doesn't keep dealing the same puzzle.
      const pool: Pick<Puzzle, "start" | "target">[] = [];
      let pooled = 0;
      for (const start of shuffled(starts, random)) {
        const targets = targetsFor(start, difficulty).filter(isFree);
        pool.push(...targets.map((target) => ({ start, target })));
        if (targets.length > 0 && ++pooled === POOLED_STARTS) break;
      }
      if (pool.length === 0) throw new Error(`No fair ${difficulty} puzzle is left`);
      const { start, target } = pool[Math.floor(random() * pool.length)];
      used.add(start.id).add(target.id);
      return {
        id: `${difficulty}-${crypto.randomUUID()}`,
        difficulty,
        start,
        target,
        par: level.par,
      };
    };
    return Object.fromEntries(
      DIFFICULTIES.map((difficulty) => [difficulty, generate(difficulty)]),
    ) as PuzzleSet;
  }

  return {
    entities: data.entities,
    getEntity,
    getNeighbors,
    getEdge: complete.edge,
    getBoardLink,
    bestRoute,
    search,
    generatePuzzleSet,
  };
}

let instance: Graph | undefined;

/** The game's graph, built from the data files on first use. */
export function getGraph(): Graph {
  if (!instance) {
    const { entities, links } = graphJson as unknown as GraphFile;
    const fair = fairJson as FairFile;
    instance = createGraph(
      { entities, adjacency: decodeLinks(entities.map(({ id }) => id), links) },
      { ids: fair.ids, adjacency: decodeLinks(fair.ids, fair.links), ends: fair.ends },
    );
  }
  return instance;
}
