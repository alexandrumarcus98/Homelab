import type { LucideIcon } from "lucide-react";
import type { ButtonHTMLAttributes } from "react";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "icon";
  icon?: LucideIcon;
  busy?: boolean;
}

const VARIANT_CLASSES: Record<NonNullable<ButtonProps["variant"]>, string> = {
  primary: "bg-primary text-on-primary rounded-full px-4 py-2 text-label-lg hover:opacity-90",
  secondary:
    "border border-outline-variant bg-surface-lowest text-on-surface rounded-full px-4 py-2 text-label-lg hover:bg-surface-low",
  icon: "h-10 w-10 rounded-full border border-outline-variant bg-surface-container text-on-surface hover:bg-surface-high",
};

export function Button({
  variant = "primary",
  icon: Icon,
  busy = false,
  disabled,
  className = "",
  type = "button",
  children,
  ...rest
}: ButtonProps) {
  const isDisabled = Boolean(disabled || busy);
  return (
    <button
      type={type}
      disabled={isDisabled}
      aria-busy={busy ? "true" : undefined}
      className={[
        "inline-flex items-center justify-center gap-2 transition-colors duration-(--dur-state-change) ease-(--ease-state-change)",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
        VARIANT_CLASSES[variant],
        isDisabled ? "opacity-40 cursor-not-allowed" : "cursor-pointer",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...rest}
    >
      {Icon ? <Icon className="h-4 w-4 shrink-0" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}
