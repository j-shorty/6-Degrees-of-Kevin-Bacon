import { errorResponse } from "@/app/api/_lib/errors";
import { getGraph } from "@/lib/graph";
import type { PathResponse } from "@/lib/types";

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const from = params.get("from");
  const to = params.get("to");
  if (!from || !to) return errorResponse(400, "from and to are required");

  const graph = getGraph();
  if (!graph.getEntity(from)) return errorResponse(404, "Unknown entity: from");
  if (!graph.getEntity(to)) return errorResponse(404, "Unknown entity: to");
  const route = graph.bestRoute(from, to);
  if (route === null) return errorResponse(404, "No well-known route links these two");
  return Response.json(route satisfies PathResponse);
}
