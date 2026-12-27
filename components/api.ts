import type {
  GuessRequest,
  GuessResponse,
  HintResponse,
  PathResponse,
  PuzzleSet,
  SearchResponse,
} from "@/lib/types";

const TIMEOUT_MS = 30_000;

async function request<T>(
  url: string,
  signal?: AbortSignal,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(TIMEOUT_MS)]),
  });
  if (!response.ok) throw new Error(`${url} responded ${response.status}`);
  return (await response.json()) as T;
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

export function fetchHint(from: string, to: string) {
  const params = new URLSearchParams({ from, to });
  return request<HintResponse>(`/api/hint?${params}`);
}

export function fetchPath(from: string, to: string, signal: AbortSignal) {
  const params = new URLSearchParams({ from, to });
  return request<PathResponse>(`/api/path?${params}`, signal);
}
