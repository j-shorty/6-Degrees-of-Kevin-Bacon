import { errorResponse } from "@/app/api/_lib/errors";
import { checkMovies } from "@/app/api/_lib/movies";
import { getGraph } from "@/lib/graph";
import { levelFor, type GuessResponse } from "@/lib/types";

const isIdList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((id) => typeof id === "string");

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, "Body must be valid JSON");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return errorResponse(400, "Body must be a JSON object");
  }

  const { movieIds, actorIds, guessedId } = body as Record<string, unknown>;
  if (!isIdList(movieIds) || !isIdList(actorIds) || typeof guessedId !== "string") {
    return errorResponse(400, "movieIds and actorIds must be lists of ids, and guessedId an id");
  }
  const problem = checkMovies(movieIds);
  if (problem) return problem;
  const { guesses } = levelFor(movieIds.length)!;
  if (actorIds.length >= guesses || new Set(actorIds).size !== actorIds.length) {
    return errorResponse(400, `actorIds must be fewer than ${guesses} distinct ids`);
  }
  if (actorIds.includes(guessedId)) {
    return errorResponse(400, "guessedId is already on the board");
  }

  const graph = getGraph();
  const actors = [...actorIds, guessedId].map((id) => graph.getEntity(id));
  if (actors.includes(undefined)) return errorResponse(404, "Unknown actor");
  if (actors.some((entity) => entity!.type !== "person")) {
    return errorResponse(400, "Every guess must be an actor");
  }

  return Response.json({
    entity: graph.getEntity(guessedId)!,
    links: [
      ...movieIds.flatMap((movie) => graph.linkToMovie(guessedId, movie) ?? []),
      ...actorIds.flatMap((actor) => graph.linkActors(guessedId, actor, movieIds) ?? []),
    ],
  } satisfies GuessResponse);
}
