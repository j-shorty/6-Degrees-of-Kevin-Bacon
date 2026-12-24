import type { BoardLink } from "./types";

/** Two people who worked together, on a movie nobody has named yet. */
export const isHint = (link: BoardLink) => link.roles.length === 0;

/** Steps out from `start` along credits. Hints don't connect anything. */
function reachableFrom(links: readonly BoardLink[], start: string): Map<string, string | null> {
  const credits = links.filter((link) => !isHint(link));
  const cameFrom = new Map<string, string | null>([[start, null]]);
  for (const id of cameFrom.keys()) {
    for (const { from, to } of credits) {
      const other = from === id ? to : to === id ? from : null;
      if (other !== null && !cameFrom.has(other)) cameFrom.set(other, id);
    }
  }
  return cameFrom;
}

/** The shortest chain of credits from `start` to `target`, or null while they are apart. */
export function boardPath(
  links: readonly BoardLink[],
  start: string,
  target: string,
): string[] | null {
  const cameFrom = reachableFrom(links, start);
  if (!cameFrom.has(target)) return null;
  const path: string[] = [];
  for (let at: string | null = target; at !== null; at = cameFrom.get(at) ?? null) path.push(at);
  return path.reverse();
}

/** The lines worth drawing: a hint is no use once credits already join the two people. */
export function visibleLinks(links: readonly BoardLink[]): BoardLink[] {
  const groups = new Map<string, Map<string, string | null>>();
  const groupOf = (id: string) => {
    const group = groups.get(id) ?? reachableFrom(links, id);
    for (const member of group.keys()) groups.set(member, group);
    return group;
  };
  return links.filter((link) => !isHint(link) || !groupOf(link.from).has(link.to));
}
