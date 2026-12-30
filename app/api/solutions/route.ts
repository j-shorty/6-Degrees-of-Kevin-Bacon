import { errorResponse } from "@/app/api/_lib/errors";
import { readMovies } from "@/app/api/_lib/movies";
import { getGraph } from "@/lib/graph";
import type { SolutionsResponse } from "@/lib/types";

export async function GET(request: Request): Promise<Response> {
  const movies = readMovies(request);
  if (movies instanceof Response) return movies;
  const found = getGraph().solutions(movies);
  if (found === null) return errorResponse(404, "No well-known answer connects these");
  return Response.json(found satisfies SolutionsResponse);
}
