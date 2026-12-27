import { Drama, Film } from "lucide-react";
import type { Entity } from "@/lib/types";

const KINDS = {
  movie: { label: "Movie", Icon: Film, className: "text-movie" },
  person: { label: "Actor", Icon: Drama, className: "text-actor" },
};

export const entityKind = (entity: Entity) => KINDS[entity.type];

export function EntityBadge({ entity }: { entity: Entity }) {
  const { label, Icon, className } = entityKind(entity);
  return (
    <span
      className={`inline-flex items-center gap-1 text-xs font-medium ${className}`}
    >
      <Icon aria-hidden className="size-3.5 shrink-0" />
      {label}
    </span>
  );
}
