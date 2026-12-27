import { getGraph } from "@/lib/graph";
import { errorResponse } from "./errors";

/** Reads `from` and `to` from the query, or answers with what is wrong with them. */
export function readEnds(request: Request): { from: string; to: string } | Response {
  const params = new URL(request.url).searchParams;
  const [from, to] = [params.get("from"), params.get("to")];
  if (!from || !to) return errorResponse(400, "from and to are required");
  if (!getGraph().getEntity(from)) return errorResponse(404, "Unknown entity: from");
  if (!getGraph().getEntity(to)) return errorResponse(404, "Unknown entity: to");
  return { from, to };
}
