import { Clapperboard, Drama, Film, Music, type LucideIcon } from "lucide-react";
import type { Entity, PersonRole } from "@/lib/types";

type BadgeKind = PersonRole | "movie";

const BADGES: Record<
  BadgeKind,
  { label: string; Icon: LucideIcon; className: string }
> = {
  movie: { label: "Movie", Icon: Film, className: "text-movie" },
  actor: { label: "Actor", Icon: Drama, className: "text-actor" },
  director: {
    label: "Director",
    Icon: Clapperboard,
    className: "text-director",
  },
  composer: { label: "Composer", Icon: Music, className: "text-composer" },
};

export function entityKind(entity: Entity) {
  return BADGES[
    entity.type === "movie" ? "movie" : (entity.primaryRole ?? "actor")
  ];
}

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
