import { errorResponse } from "@/app/api/_lib/errors";
import { getGraph } from "@/lib/graph";
import { MAX_GUESSES, type GuessResponse } from "@/lib/types";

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

  const { startId, targetId, actorIds, guessedId } = body as Record<string, unknown>;
  if (
    typeof startId !== "string" ||
    typeof targetId !== "string" ||
    typeof guessedId !== "string"
  ) {
    return errorResponse(400, "startId, targetId and guessedId must be strings");
  }
  if (
    !Array.isArray(actorIds) ||
    actorIds.length >= MAX_GUESSES ||
    !actorIds.every((id): id is string => typeof id === "string") ||
    new Set(actorIds).size !== actorIds.length
  ) {
    return errorResponse(400, `actorIds must be fewer than ${MAX_GUESSES} distinct ids`);
  }
  if (actorIds.includes(guessedId)) {
    return errorResponse(400, "guessedId is already on the board");
  }

  const graph = getGraph();
  const ends = [startId, targetId];
  const actors = [...actorIds, guessedId];
  if (![...ends, ...actors].every((id) => graph.getEntity(id))) {
    return errorResponse(404, "Unknown entity");
  }
  const isType = (type: string) => (id: string) => graph.getEntity(id)!.type === type;
  if (startId === targetId || !ends.every(isType("movie")) || !actors.every(isType("person"))) {
    return errorResponse(400, "The ends must be two movies, and every guess an actor");
  }

  return Response.json({
    entity: graph.getEntity(guessedId)!,
    links: [
      ...ends.flatMap((end) => graph.linkToEnd(guessedId, end) ?? []),
      ...actorIds.flatMap((actor) => graph.linkActors(guessedId, actor, ends) ?? []),
    ],
  } satisfies GuessResponse);
}
