import { errorResponse } from "@/app/api/_lib/errors";
import { readMovies } from "@/app/api/_lib/movies";
import { getGraph } from "@/lib/graph";
import type { HintResponse } from "@/lib/types";

export async function GET(request: Request): Promise<Response> {
  const movies = readMovies(request);
  if (movies instanceof Response) return movies;
  const hint = getGraph().hint(movies);
  if (hint === null) return errorResponse(404, "No well-known answer connects these");
  return Response.json(hint satisfies HintResponse);
}
