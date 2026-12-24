import type { Entity } from "@/lib/types";
import { entityKind } from "./EntityBadge";

interface EntityCircleProps {
  entity: Entity;
  /** Thicker, warm ring for the ends of the puzzle and the winning route. */
  highlight?: boolean;
}

export function EntityCircle({ entity, highlight = false }: EntityCircleProps) {
  const { Icon, className } = entityKind(entity);
  return (
    <span
      className={`flex size-14 shrink-0 items-center justify-center rounded-full bg-surface ${className} ${
        highlight ? "border-2 border-marquee" : "border border-current"
      }`}
    >
      <Icon aria-hidden className="size-6" />
    </span>
  );
}
