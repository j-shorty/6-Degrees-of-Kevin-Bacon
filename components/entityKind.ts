import { Drama, Film } from "lucide-react";
import type { Entity } from "@/lib/types";

const KINDS = {
  movie: { label: "Movie", Icon: Film, className: "text-movie" },
  person: { label: "Actor", Icon: Drama, className: "text-actor" },
};

export const entityKind = (entity: Entity) => KINDS[entity.type];
