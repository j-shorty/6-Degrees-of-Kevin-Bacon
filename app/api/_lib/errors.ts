import type { ApiError } from "@/lib/types";

export function errorResponse(status: number, error: string): Response {
  return Response.json({ error } satisfies ApiError, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}
