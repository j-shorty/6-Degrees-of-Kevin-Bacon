import { errorResponse } from "@/app/api/_lib/errors";
import { getGraph } from "@/lib/graph";
import type { SearchResponse } from "@/lib/types";

const MAX_QUERY_LENGTH = 100;

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const query = (params.get("q") ?? "").slice(0, MAX_QUERY_LENGTH);
  const type = params.get("type") ?? undefined;
  if (type !== undefined && type !== "movie" && type !== "person") {
    return errorResponse(400, 'type must be "movie" or "person"');
  }
  return Response.json({ results: getGraph().search(query, type) } satisfies SearchResponse);
}
