import { errorResponse } from "@/app/api/_lib/errors";
import { boardPath } from "@/lib/board";
import { getGraph } from "@/lib/graph";
import { MAX_GUESSES, type BoardLink, type GuessResponse } from "@/lib/types";

/** Start, target and every earlier guess. */
const MAX_BOARD = MAX_GUESSES + 1;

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

  const { startId, targetId, boardIds, guessedId } = body as Record<string, unknown>;
  if (
    typeof startId !== "string" ||
    typeof targetId !== "string" ||
    typeof guessedId !== "string"
  ) {
    return errorResponse(400, "startId, targetId and guessedId must be strings");
  }
  if (
    !Array.isArray(boardIds) ||
    boardIds.length > MAX_BOARD ||
    !boardIds.every((id): id is string => typeof id === "string") ||
    new Set(boardIds).size !== boardIds.length ||
    !boardIds.includes(startId) ||
    !boardIds.includes(targetId)
  ) {
    return errorResponse(400, "boardIds must be distinct ids that include startId and targetId");
  }
  if (boardIds.includes(guessedId)) {
    return errorResponse(400, "guessedId is already on the board");
  }

  const graph = getGraph();
  const entity = graph.getEntity(guessedId);
  if (!entity) return errorResponse(404, "Unknown entity: guessedId");
  if (!boardIds.every((id) => graph.getEntity(id))) {
    return errorResponse(404, "Unknown entity in boardIds");
  }

  const linksFrom = (from: string, others: string[]): BoardLink[] =>
    others.flatMap((to) => graph.getBoardLink(from, to) ?? []);
  const links = linksFrom(guessedId, boardIds);
  const earlier = boardIds.flatMap((id, index) => linksFrom(id, boardIds.slice(0, index)));

  return Response.json({
    entity,
    links,
    solved: boardPath([...earlier, ...links], startId, targetId) !== null,
    miss: links.length === 0,
  } satisfies GuessResponse);
}
