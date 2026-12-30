import { getGraph } from "@/lib/graph";
import { errorResponse } from "./errors";

/** Reads `from` and `to`, two different movies, or answers with what is wrong with them. */
export function readEnds(request: Request): { from: string; to: string } | Response {
  const params = new URL(request.url).searchParams;
  const [from, to] = [params.get("from"), params.get("to")];
  if (!from || !to) return errorResponse(400, "from and to are required");
  const ends = [from, to].map((id) => getGraph().getEntity(id));
  if (ends.includes(undefined)) return errorResponse(404, "Unknown movie");
  if (from === to || ends.some((entity) => entity!.type !== "movie")) {
    return errorResponse(400, "from and to must be two different movies");
  }
  return { from, to };
}
