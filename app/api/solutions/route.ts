import { readEnds } from "@/app/api/_lib/ends";
import { errorResponse } from "@/app/api/_lib/errors";
import { getGraph } from "@/lib/graph";
import type { SolutionsResponse } from "@/lib/types";

export async function GET(request: Request): Promise<Response> {
  const ends = readEnds(request);
  if (ends instanceof Response) return ends;
  const found = getGraph().solutions(ends.from, ends.to);
  if (found === null) return errorResponse(404, "These two are not two or three actors apart");
  return Response.json(found satisfies SolutionsResponse);
}
