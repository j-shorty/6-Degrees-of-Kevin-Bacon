import { getGraph } from "@/lib/graph";
import type { SearchResponse } from "@/lib/types";

const MAX_QUERY_LENGTH = 100;

export async function GET(request: Request): Promise<Response> {
  const query = new URL(request.url).searchParams.get("q") ?? "";
  const results = getGraph().search(query.slice(0, MAX_QUERY_LENGTH));
  return Response.json({ results } satisfies SearchResponse);
}
