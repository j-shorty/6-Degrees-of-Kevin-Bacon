import { CircleAlert } from "lucide-react";
import type { Entity } from "@/lib/types";
import type { Notice } from "./useGame";

interface GuessNoticeProps {
  notice: Notice | null;
  /** Holds a line open so that a message does not shift the page. */
  reserveSpace: boolean;
  onRetry: (entity: Entity) => void;
}

/** Both live regions stay mounted so that screen readers announce changes. */
export function GuessNotice({ notice, reserveSpace, onRetry }: GuessNoticeProps) {
  const error = notice?.tone === "error" ? notice : null;
  const info = notice?.tone === "info" ? notice : null;
  const retry = error?.retry;
  return (
    <div className={`text-sm ${reserveSpace ? "min-h-6" : ""}`}>
      <div role="alert">
        {error && (
          <p className="flex items-start gap-2 text-bad">
            <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0 wrap-anywhere">{error.text}</span>
          </p>
        )}
      </div>
      {retry && (
        <button
          type="button"
          onClick={() => onRetry(retry)}
          className="ml-6 min-h-10 font-medium underline underline-offset-2"
        >
          Try again
        </button>
      )}
      <p role="status" className="text-muted wrap-anywhere">
        {info?.text}
      </p>
    </div>
  );
}
