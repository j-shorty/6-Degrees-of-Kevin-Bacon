import { readEnds } from "@/app/api/_lib/ends";
import { errorResponse } from "@/app/api/_lib/errors";
import { getGraph } from "@/lib/graph";
import type { HintResponse } from "@/lib/types";

export async function GET(request: Request): Promise<Response> {
  const ends = readEnds(request);
  if (ends instanceof Response) return ends;
  const hint = getGraph().hint(ends.from, ends.to);
  if (hint === null) return errorResponse(404, "No well-known route links these two");
  return Response.json(hint satisfies HintResponse);
}
