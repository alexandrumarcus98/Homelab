import * as Tooltip from "@radix-ui/react-tooltip";
import { Link, useRouterState } from "@tanstack/react-router";
import { ChevronLeft, LogOut, Waypoints } from "lucide-react";
import { useState } from "react";
import { maskEmail } from "@/lib/format";
import { BOOTH_NAV_ITEMS, NAV_GROUPS, OPS_NAV_ITEMS } from "./nav";
import { StatusChip } from "./StatusChip";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";

export const RAIL_STORAGE_KEY = "malex-ops-rail";

export function readInitialCollapsed(): boolean {
  try {
    return window.localStorage.getItem(RAIL_STORAGE_KEY) === "collapsed";
  } catch {
    return false;
  }
}

export interface RailProps {
  up: number;
  total: number;
  logsWarn1h?: number;
  viewerEmail?: string;
}

export function Rail({ up, total, logsWarn1h = 0, viewerEmail }: RailProps) {
  const [collapsed, setCollapsed] = useState<boolean>(() => readInitialCollapsed());
  const [revealEmail, setRevealEmail] = useState(false);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const activeBoothTab = useRouterState({
    select: (s) => {
      const search = s.location.search as Record<string, unknown>;
      return typeof search.tab === "string" ? search.tab : "overview";
    },
  });
  const isBooth = pathname === "/booth" || pathname.startsWith("/booth/");

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(RAIL_STORAGE_KEY, next ? "collapsed" : "expanded");
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  };

  return (
    <Tooltip.Provider delayDuration={150}>
      <aside
        aria-label="Primary navigation"
        className={[
          "sticky top-0 z-30 flex h-dvh shrink-0 self-start flex-col bg-rail text-on-rail transition-[width] duration-(--dur-surface-enter) ease-(--ease-surface-enter)",
          collapsed ? "w-rail-collapsed" : "w-rail",
        ].join(" ")}
      >
        <div className="flex items-center justify-between gap-2 px-4 pt-5 pb-4">
          <Link
            to="/"
            className="flex items-center gap-2 text-on-rail focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rail-active rounded-sm"
          >
            <Waypoints className="h-5 w-5 shrink-0 text-on-rail" aria-hidden="true" />
            <span className={collapsed ? "sr-only" : "font-display text-headline-md tracking-tight"}>malex.ops</span>
          </Link>
        </div>

        <button
          type="button"
          onClick={toggleCollapsed}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="absolute top-1/2 -right-3 z-20 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-outline-variant bg-surface-container text-on-surface cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <ChevronLeft
            className={[
              "h-4 w-4 transition-transform duration-(--dur-state-change)",
              collapsed ? "rotate-180" : "",
            ].join(" ")}
            aria-hidden="true"
          />
        </button>

        {!collapsed ? (
          <div className="space-y-3 px-4 pb-4">
            <WorkspaceSwitcher />
            <StatusChip up={up} total={total} />
          </div>
        ) : (
          <div className="flex justify-center pb-4">
            <StatusChip up={up} total={total} compact />
          </div>
        )}

        <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-2">
          {isBooth ? (
            <div className="space-y-1">
              <p className={collapsed ? "sr-only" : "px-3 pb-1 text-label-sm uppercase tracking-wider text-rail-muted"}>
                Booth
              </p>
              <ul className="space-y-1">
                {BOOTH_NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = activeBoothTab === item.tab;
                  const linkEl = (
                    <Link
                      to="/booth"
                      search={item.tab === "overview" ? {} : { tab: item.tab }}
                      aria-current={active ? "page" : undefined}
                      className={[
                        "flex items-center rounded-full py-2 text-label-lg transition-colors duration-(--dur-state-change)",
                        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rail-active",
                        collapsed ? "justify-center px-2" : "justify-between px-3",
                        active ? "bg-rail-active text-on-rail-active" : "text-on-rail hover:bg-primary-container",
                      ].join(" ")}
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span className={collapsed ? "sr-only" : "truncate"}>{item.label}</span>
                      </span>
                    </Link>
                  );
                  return (
                    <li key={item.tab}>
                      {collapsed ? (
                        <Tooltip.Root>
                          <Tooltip.Trigger asChild>{linkEl}</Tooltip.Trigger>
                          <Tooltip.Portal>
                            <Tooltip.Content
                              side="right"
                              sideOffset={8}
                              className="z-50 rounded-base bg-inverse-surface px-2.5 py-1 text-label-sm text-inverse-on-surface"
                            >
                              {item.label}
                            </Tooltip.Content>
                          </Tooltip.Portal>
                        </Tooltip.Root>
                      ) : (
                        linkEl
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : (
            NAV_GROUPS.map((group) => (
              <div key={group} className="space-y-1">
                <p
                  className={collapsed ? "sr-only" : "px-3 pb-1 text-label-sm uppercase tracking-wider text-rail-muted"}
                >
                  {group}
                </p>
                <ul className="space-y-1">
                  {OPS_NAV_ITEMS.filter((item) => item.group === group).map((item) => {
                    const Icon = item.icon;
                    const active = pathname === item.to;
                    const badge = item.badgeKey === "logsWarn1h" && logsWarn1h > 0 ? logsWarn1h : null;

                    const linkEl = (
                      <Link
                        to={item.to}
                        aria-current={active ? "page" : undefined}
                        className={[
                          "flex items-center rounded-full py-2 text-label-lg transition-colors duration-(--dur-state-change)",
                          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rail-active",
                          collapsed ? "justify-center px-2" : "justify-between px-3",
                          active ? "bg-rail-active text-on-rail-active" : "text-on-rail hover:bg-primary-container",
                        ].join(" ")}
                      >
                        <span className="flex items-center gap-3 min-w-0">
                          <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span className={collapsed ? "sr-only" : "truncate"}>{item.label}</span>
                        </span>
                        {!collapsed && badge !== null ? (
                          <span className="num rounded-full bg-card-amber px-2 py-0.5 text-mono-sm text-on-card">
                            {badge}
                          </span>
                        ) : null}
                      </Link>
                    );

                    return (
                      <li key={item.to}>
                        {collapsed ? (
                          <Tooltip.Root>
                            <Tooltip.Trigger asChild>{linkEl}</Tooltip.Trigger>
                            <Tooltip.Portal>
                              <Tooltip.Content
                                side="right"
                                sideOffset={8}
                                className="z-50 rounded-base bg-inverse-surface px-2.5 py-1 text-label-sm text-inverse-on-surface"
                              >
                                {item.label}
                              </Tooltip.Content>
                            </Tooltip.Portal>
                          </Tooltip.Root>
                        ) : (
                          linkEl
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          )}
        </nav>

        <div className="border-t border-primary-container px-4 py-4">
          {!collapsed && viewerEmail ? (
            <p
              onMouseEnter={() => setRevealEmail(true)}
              onMouseLeave={() => setRevealEmail(false)}
              className="num mb-2 truncate text-mono-sm text-rail-muted"
            >
              {revealEmail ? viewerEmail : maskEmail(viewerEmail)}
            </p>
          ) : null}
          <a
            href="/cdn-cgi/access/logout"
            className={[
              "flex items-center gap-2 rounded-full py-1.5 text-label-sm text-rail-muted hover:text-on-rail",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rail-active",
              collapsed ? "justify-center" : "",
            ].join(" ")}
          >
            <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className={collapsed ? "sr-only" : ""}>Lock session</span>
          </a>
        </div>
      </aside>
    </Tooltip.Provider>
  );
}
