"use client";

import type { KeyboardEvent } from "react";
import { Check, X } from "lucide-react";
import { DIFFICULTIES, type Difficulty } from "@/lib/types";
import { DIFFICULTY_LABELS } from "./copy";
import type { Rounds } from "./useGame";

export const PANEL_ID = "puzzle-panel";
export const tabId = (difficulty: Difficulty) => `tab-${difficulty}`;

interface DifficultyTabsProps {
  active: Difficulty;
  rounds: Rounds | null;
  onSelect: (difficulty: Difficulty) => void;
}

export function DifficultyTabs({
  active,
  rounds,
  onSelect,
}: DifficultyTabsProps) {
  function handleKeyDown(event: KeyboardEvent) {
    const last = DIFFICULTIES.length - 1;
    const index = DIFFICULTIES.indexOf(active);
    const next = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onSelect(DIFFICULTIES[next]);
    document.getElementById(tabId(DIFFICULTIES[next]))?.focus();
  }

  return (
    <div role="tablist" aria-label="Difficulty" className="flex border-b border-line sm:border-b-0">
      {DIFFICULTIES.map((difficulty) => {
        const selected = difficulty === active;
        const status = rounds?.[difficulty].status;
        return (
          <button
            key={difficulty}
            id={tabId(difficulty)}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={selected ? PANEL_ID : undefined}
            tabIndex={selected ? 0 : -1}
            onClick={() => onSelect(difficulty)}
            onKeyDown={handleKeyDown}
            className={`inline-flex min-h-11 items-center gap-1.5 border-b-2 px-3 text-sm font-medium transition-colors sm:px-4 ${
              selected
                ? "border-marquee text-ink"
                : "border-transparent text-muted hover:text-ink"
            }`}
          >
            {DIFFICULTY_LABELS[difficulty]}
            {status === "won" && (
              <>
                <Check aria-hidden className="size-4 text-good" />
                <span className="sr-only">, solved</span>
              </>
            )}
            {status === "lost" && (
              <>
                <X aria-hidden className="size-4 text-bad" />
                <span className="sr-only">, lost</span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}
