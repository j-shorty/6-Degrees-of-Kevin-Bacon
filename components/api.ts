import type {
  Entity,
  GuessRequest,
  GuessResponse,
  HintResponse,
  PuzzleSet,
  SearchResponse,
  SolutionsResponse,
} from "@/lib/types";

const TIMEOUT_MS = 30_000;

/**
 * Times out by hand: AbortSignal.any() is missing before Safari 17.4, where
 * calling it made every request fail before it was sent.
 */
async function request<T>(
  url: string,
  signal?: AbortSignal,
  init?: RequestInit,
): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener("abort", abort);
  const timer = setTimeout(abort, TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (!response.ok) throw new Error(`${url} responded ${response.status}`);
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

export function fetchPuzzles(signal: AbortSignal) {
  return request<PuzzleSet>("/api/puzzles", signal, { cache: "no-store" });
}

export function searchEntities(q: string, signal: AbortSignal) {
  const params = new URLSearchParams({ q });
  return request<SearchResponse>(`/api/search?${params}`, signal);
}

export function postGuess(body: GuessRequest, signal: AbortSignal) {
  return request<GuessResponse>("/api/guess", signal, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const moviesQuery = (movies: Entity[]) =>
  new URLSearchParams({ movies: movies.map(({ id }) => id).join() });

export function fetchHint(movies: Entity[]) {
  return request<HintResponse>(`/api/hint?${moviesQuery(movies)}`);
}

export function fetchSolutions(movies: Entity[], signal: AbortSignal) {
  return request<SolutionsResponse>(`/api/solutions?${moviesQuery(movies)}`, signal);
}
