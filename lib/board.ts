import type { BoardLink } from "./types";

/** Everything the lines join to `from`, itself included, using only circles that `allow` accepts. */
function reach(
  links: readonly BoardLink[],
  from: string,
  allow: (id: string) => boolean = () => true,
): Set<string> {
  const found = new Set([from]);
  for (const id of found) {
    for (const link of links) {
      const other = link.from === id ? link.to : link.to === id ? link.from : null;
      if (other !== null && allow(other)) found.add(other);
    }
  }
  return found;
}

/** Whether the lines join every movie into one group. */
export function isSolved(links: readonly BoardLink[], movies: readonly string[]): boolean {
  const found = reach(links, movies[0]);
  return movies.every((id) => found.has(id));
}

/**
 * One actor from each movie, all joined to each other, or null if the board has
 * no such group. No actor is in two of a puzzle's movies, so nothing smaller can win.
 */
export function optimalActors(
  links: readonly BoardLink[],
  movies: readonly string[],
): string[] | null {
  const casts = movies.map((id) =>
    links.filter(({ to, movie }) => movie === null && to === id).map(({ from }) => from),
  );
  const chosen: string[] = [];
  const search = (): string[] | null => {
    if (chosen.length === movies.length) {
      return reach(links, chosen[0], (id) => chosen.includes(id)).size === chosen.length
        ? [...chosen]
        : null;
    }
    for (const actor of casts[chosen.length]) {
      chosen.push(actor);
      const found = search();
      if (found) return found;
      chosen.pop();
    }
    return null;
  };
  return search();
}

/** The lines that win the puzzle, without dead ends or detours. Empty until it is solved. */
export function winningLinks(
  links: readonly BoardLink[],
  movies: readonly string[],
): Set<BoardLink> {
  if (!isSolved(links, movies)) return new Set();
  const optimal = optimalActors(links, movies);
  const needed = new Set(optimal ?? links.map(({ from }) => from));
  if (!optimal) {
    // Drop every actor the rest can do without.
    for (const actor of [...needed]) {
      needed.delete(actor);
      const found = reach(links, movies[0], (id) => needed.has(id) || movies.includes(id));
      if (!movies.every((id) => found.has(id))) needed.add(actor);
    }
  }
  const kept = links.filter(({ from, to }) =>
    [from, to].every((id) => needed.has(id) || movies.includes(id)),
  );
  return joiningLinks(kept);
}

/** The lines that joined two separate groups when they appeared. */
function joiningLinks(links: readonly BoardLink[]): Set<BoardLink> {
  const groups = new Map<string, Set<string>>();
  const groupOf = (id: string) => groups.get(id) ?? new Set([id]);
  return new Set(
    links.filter(({ from, to }) => {
      const [a, b] = [groupOf(from), groupOf(to)];
      if (a.has(to)) return false;
      const merged = new Set([...a, ...b]);
      for (const id of merged) groups.set(id, merged);
      return true;
    }),
  );
}

/**
 * The lines that joined up something new when they appeared. Famous actors have
 * nearly all worked together, so the rest are drawn faintly and without a label.
 * `links` must be in the order they were made, which keeps earlier answers fixed.
 */
export function mainLinks(links: readonly BoardLink[]): Set<BoardLink> {
  const joining = joiningLinks(links);
  // Being in one of the puzzle's movies always matters.
  return new Set(links.filter((link) => joining.has(link) || link.movie === null));
}
