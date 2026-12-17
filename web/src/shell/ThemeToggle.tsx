import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/lib/theme";

export interface ThemeToggleProps {
  onDarkRail?: boolean;
}

export function ThemeToggle({ onDarkRail = false }: ThemeToggleProps) {
  const { theme, toggle } = useTheme();
  const isDark = theme === "dark";

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={isDark}
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
      className={[
        "inline-flex h-10 w-10 items-center justify-center rounded-full transition-colors duration-(--dur-state-change) cursor-pointer",
        "focus-visible:outline-2 focus-visible:outline-offset-2",
        onDarkRail
          ? "bg-primary-container text-on-rail hover:bg-surface-high focus-visible:outline-rail-active"
          : "border border-outline-variant bg-surface-container text-on-surface hover:bg-surface-high focus-visible:outline-primary",
      ].join(" ")}
    >
      {isDark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
    </button>
  );
}
