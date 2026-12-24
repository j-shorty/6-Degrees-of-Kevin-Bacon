import type { ComponentProps } from "react";

const VARIANTS = {
  primary: "bg-marquee text-bg hover:bg-ink",
  secondary: "border border-line text-ink hover:border-muted hover:bg-surface",
};

interface ButtonProps extends ComponentProps<"button"> {
  variant?: keyof typeof VARIANTS;
}

export function Button({
  variant = "secondary",
  className = "",
  ...props
}: ButtonProps) {
  return (
    <button
      type="button"
      className={`inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded px-4 py-2 text-sm font-medium transition-colors aria-disabled:cursor-default aria-disabled:opacity-60 ${VARIANTS[variant]} ${className}`}
      {...props}
    />
  );
}
