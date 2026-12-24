"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { LoaderCircle, Search } from "lucide-react";
import type { Entity, SearchResult } from "@/lib/types";
import { searchEntities } from "./api";
import { plural } from "./copy";
import { EntityBadge } from "./EntityBadge";

const DEBOUNCE_MS = 120;

interface SearchComboboxProps {
  /** The query clears whenever this changes. */
  resetKey: string;
  /** A guess is being checked, so nothing can be chosen. */
  busy: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  onChoose: (entity: Entity) => void;
}

/** What a search returned, tagged with the search it answers. `results` is null on failure. */
interface Answer {
  key: string;
  results: SearchResult[] | null;
}

export function SearchCombobox({
  resetKey,
  busy,
  inputRef,
  onChoose,
}: SearchComboboxProps) {
  const id = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [attempt, setAttempt] = useState(0);

  const [seenResetKey, setSeenResetKey] = useState(resetKey);
  if (seenResetKey !== resetKey) {
    setSeenResetKey(resetKey);
    setQuery("");
    setOpen(false);
    setActiveIndex(0);
  }

  const text = query.trim();
  const searchKey = `${attempt}:${text}`;

  // Only an answer to exactly the current search counts. Anything older is "searching".
  const settled = text !== "" && answer?.key === searchKey;
  const results = (settled && answer.results) || [];
  const failed = settled && answer.results === null;
  const expanded = open && results.length > 0;

  useEffect(() => {
    if (!text) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const settle = (found: SearchResult[] | null) => {
        if (!controller.signal.aborted)
          setAnswer({ key: searchKey, results: found });
      };
      searchEntities(text, controller.signal).then(
        (response) => settle(response.results),
        () => settle(null),
      );
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchKey, text]);

  function moveTo(index: number) {
    setActiveIndex(index);
    listRef.current?.children[index]?.scrollIntoView({ block: "nearest" });
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        event.preventDefault();
        if (!open) {
          setOpen(true);
          return;
        }
        if (results.length === 0) return;
        const step = event.key === "ArrowDown" ? 1 : -1;
        moveTo((activeIndex + step + results.length) % results.length);
        return;
      }
      case "Enter": {
        event.preventDefault();
        const entity = expanded ? results[activeIndex] : undefined;
        if (entity && !busy) onChoose(entity);
        return;
      }
      case "Escape":
        event.preventDefault();
        if (open && text) setOpen(false);
        else setQuery("");
    }
  }

  const status = failed
    ? "Search failed."
    : !settled
      ? "Searching…"
      : results.length === 0
        ? `No movies or people match “${text}”.`
        : plural(results.length, "result");

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={`${id}-input`} className="sr-only">
        Add a movie or person
      </label>
      <div className="relative">
        {busy ? (
          <LoaderCircle
            aria-hidden
            className="pointer-events-none absolute top-3.5 left-3 size-5 text-marquee motion-safe:animate-spin"
          />
        ) : (
          <Search
            aria-hidden
            className="pointer-events-none absolute top-3.5 left-3 size-5 text-muted"
          />
        )}
        <input
          ref={inputRef}
          id={`${id}-input`}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={`${id}-list`}
          aria-activedescendant={
            expanded ? `${id}-option-${activeIndex}` : undefined
          }
          aria-busy={busy}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          placeholder="Search for a movie or person"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onClick={() => setOpen(true)}
          onKeyDown={handleKeyDown}
          className="h-12 w-full rounded border border-muted bg-surface pr-3 pl-11 text-base text-ink placeholder:text-muted"
        />

        {open && text && (
          // Keeps focus in the input while the pointer is used in the popup.
          <div
            onMouseDown={(event) => event.preventDefault()}
            className="absolute inset-x-0 top-full z-20 mt-1 rounded border border-line bg-surface shadow-lg shadow-black/60"
          >
            {results.length > 0 ? (
              <ul
                ref={listRef}
                id={`${id}-list`}
                role="listbox"
                aria-label="Movies and people"
                className="max-h-80 overflow-y-auto py-1"
              >
                {results.map((entity, index) => (
                  <li
                    key={entity.id}
                    id={`${id}-option-${index}`}
                    role="option"
                    aria-selected={index === activeIndex}
                    onMouseMove={() => setActiveIndex(index)}
                    onClick={() => {
                      if (!busy) onChoose(entity);
                    }}
                    className={`flex min-h-11 cursor-pointer items-center justify-between gap-4 px-3 py-2 ${
                      index === activeIndex ? "bg-raised" : ""
                    }`}
                  >
                    <span className="min-w-0 wrap-anywhere">
                      {entity.name}
                      {entity.knownFor && (
                        <span className="block text-xs text-muted">
                          Known for {entity.knownFor}
                        </span>
                      )}
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      {entity.year !== undefined && (
                        <span className="text-sm tabular-nums text-muted">
                          {entity.year}
                        </span>
                      )}
                      <EntityBadge entity={entity} />
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="flex min-h-13 items-center gap-3 px-3 text-sm text-muted wrap-anywhere">
                {status}
                {failed && (
                  <button
                    type="button"
                    onClick={() => setAttempt((value) => value + 1)}
                    className="min-h-10 font-medium text-ink underline underline-offset-2"
                  >
                    Try again
                  </button>
                )}
              </p>
            )}
          </div>
        )}
        <p role="status" className="sr-only">
          {open && text ? status : ""}
        </p>
      </div>
    </div>
  );
}
