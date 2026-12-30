import { getGraph } from "@/lib/graph";
import { levelFor } from "@/lib/types";
import { errorResponse } from "./errors";

/** Says what is wrong with a puzzle's movies, or null if they could be one. */
export function checkMovies(ids: readonly string[]): Response | null {
  if (!levelFor(ids.length) || new Set(ids).size !== ids.length) {
    return errorResponse(400, "A puzzle has 2, 4 or 6 different movies");
  }
  const movies = ids.map((id) => getGraph().getEntity(id));
  if (movies.includes(undefined)) return errorResponse(404, "Unknown movie");
  if (movies.some((entity) => entity!.type !== "movie")) {
    return errorResponse(400, "Only movies can be connected");
  }
  return null;
}

/** Reads `movies`, a comma-separated list, or answers with what is wrong with it. */
export function readMovies(request: Request): string[] | Response {
  const ids = new URL(request.url).searchParams.get("movies")?.split(",") ?? [];
  return checkMovies(ids) ?? ids;
}
