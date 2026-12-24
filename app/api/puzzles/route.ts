import { connection } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { getGraph } from "@/lib/graph";
import type { PuzzleSet } from "@/lib/types";

export async function GET(): Promise<Response> {
  // Without this, Cache Components could prerender one puzzle set at build time.
  await connection();
  let puzzles: PuzzleSet;
  try {
    puzzles = getGraph().generatePuzzleSet();
  } catch (error) {
    console.error("Puzzle generation failed", error);
    return errorResponse(500, "Could not generate puzzles");
  }
  return Response.json(puzzles, { headers: { "Cache-Control": "no-store" } });
}
