import { Link, useRouterState } from "@tanstack/react-router";

export interface WorkspaceSwitcherProps {
  onNavigate?: () => void;
}

export function WorkspaceSwitcher({ onNavigate }: WorkspaceSwitcherProps) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const isMuuvies = pathname === "/muuvies" || pathname.startsWith("/muuvies/");

  return (
    <nav
      aria-label="Workspace switcher"
      className="grid grid-cols-2 rounded-full bg-primary-container p-1 text-label-sm"
    >
      <Link
        to="/"
        onClick={onNavigate}
        aria-current={!isMuuvies ? "page" : undefined}
        className={[
          "rounded-full px-3 py-1.5 text-center transition-colors duration-(--dur-state-change)",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rail-active",
          !isMuuvies ? "bg-rail-active text-on-rail-active" : "text-rail-muted hover:text-on-rail",
        ].join(" ")}
      >
        Ops
      </Link>
      <Link
        to="/muuvies"
        onClick={onNavigate}
        aria-current={isMuuvies ? "page" : undefined}
        className={[
          "rounded-full px-3 py-1.5 text-center transition-colors duration-(--dur-state-change)",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rail-active",
          isMuuvies ? "bg-rail-active text-on-rail-active" : "text-rail-muted hover:text-on-rail",
        ].join(" ")}
      >
        Muuvies
      </Link>
    </nav>
  );
}
