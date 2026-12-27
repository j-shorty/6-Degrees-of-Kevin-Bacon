import { readEnds } from "@/app/api/_lib/ends";
import { errorResponse } from "@/app/api/_lib/errors";
import { getGraph } from "@/lib/graph";
import type { PathResponse } from "@/lib/types";

export async function GET(request: Request): Promise<Response> {
  const ends = readEnds(request);
  if (ends instanceof Response) return ends;
  const route = getGraph().bestRoute(ends.from, ends.to);
  if (route === null) return errorResponse(404, "No well-known route links these two");
  return Response.json(route satisfies PathResponse);
}
