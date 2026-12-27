import type { BoardLink } from "./types";

/** The shortest chain of lines from `start` to `target`, or null while they are apart. */
export function boardPath(
  links: readonly BoardLink[],
  start: string,
  target: string,
): string[] | null {
  const cameFrom = new Map<string, string | null>([[start, null]]);
  for (const id of cameFrom.keys()) {
    for (const { from, to } of links) {
      const other = from === id ? to : to === id ? from : null;
      if (other !== null && !cameFrom.has(other)) cameFrom.set(other, id);
    }
  }
  if (!cameFrom.has(target)) return null;
  const path: string[] = [];
  for (let at: string | null = target; at !== null; at = cameFrom.get(at) ?? null) path.push(at);
  return path.reverse();
}

/**
 * The lines that joined up something new when they appeared. Famous actors have
 * nearly all worked together, so the rest are drawn faintly and without a label.
 * `links` must be in the order they were made, which keeps earlier answers fixed.
 */
export function mainLinks(links: readonly BoardLink[]): Set<BoardLink> {
  const groups = new Map<string, Set<string>>();
  const groupOf = (id: string) => groups.get(id) ?? new Set([id]);
  return new Set(
    links.filter(({ from, to, movie }) => {
      const [a, b] = [groupOf(from), groupOf(to)];
      const joinsUp = !a.has(to);
      if (joinsUp) {
        const merged = new Set([...a, ...b]);
        for (const id of merged) groups.set(id, merged);
      }
      // Being in the start or the target always matters.
      return joinsUp || movie === null;
    }),
  );
}
