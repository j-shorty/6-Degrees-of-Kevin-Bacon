import type { Role } from "@/lib/types";

/** The credit joining a person and a movie, worded the same in both directions. */
export function EdgePill({ roles }: { roles: Role[] }) {
  return (
    <span className="flex flex-col items-center gap-1">
      {roles.map((role) => (
        <span
          key={role}
          className="rounded-full border border-line px-2 py-0.5 text-[0.6875rem] font-medium tracking-wide whitespace-nowrap text-muted"
        >
          {role}
        </span>
      ))}
    </span>
  );
}
