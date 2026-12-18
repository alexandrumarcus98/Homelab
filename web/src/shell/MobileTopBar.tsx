import * as Dialog from "@radix-ui/react-dialog";
import { Link, useRouterState } from "@tanstack/react-router";
import { LogOut, Menu, Waypoints, X } from "lucide-react";
import { useState } from "react";
import { maskEmail } from "@/lib/format";
import { BOOTH_NAV_ITEMS, NAV_GROUPS, OPS_NAV_ITEMS } from "./nav";
import { StatusChip } from "./StatusChip";
import { ThemeToggle } from "./ThemeToggle";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";

export interface MobileTopBarProps {
  up: number;
  total: number;
  logsWarn1h?: number;
  viewerEmail?: string;
}

export function MobileTopBar({ up, total, logsWarn1h = 0, viewerEmail }: MobileTopBarProps) {
  const [open, setOpen] = useState(false);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const activeBoothTab = useRouterState({
    select: (s) => {
      const search = s.location.search as Record<string, unknown>;
      return typeof search.tab === "string" ? search.tab : "overview";
    },
  });
  const isBooth = pathname === "/booth" || pathname.startsWith("/booth/");

  return (
    <header className="sticky top-0 z-30 flex items-center justify-between gap-2 bg-rail px-4 py-3 text-on-rail">
      <div className="flex items-center gap-3 min-w-0">
        <Link to="/" className="flex items-center gap-2 text-on-rail">
          <Waypoints className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="font-display text-headline-md">malex.ops</span>
        </Link>
        <StatusChip up={up} total={total} suffix="up" />
      </div>

      <div className="flex items-center gap-2">
        <ThemeToggle onDarkRail />
        <Dialog.Root open={open} onOpenChange={setOpen}>
          <Dialog.Trigger asChild>
            <button
              type="button"
              aria-label="Open navigation"
              className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-primary-container text-on-rail cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rail-active"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-40 bg-rail/60 motion-safe:animate-fade-in" />
            <Dialog.Content
              aria-describedby={undefined}
              className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col bg-rail p-4 text-on-rail focus:outline-none motion-safe:animate-sheet-left"
            >
              <div className="mb-4 flex items-center justify-between">
                <Dialog.Title className="flex items-center gap-2 font-display text-headline-md text-on-rail">
                  <Waypoints className="h-5 w-5" aria-hidden="true" />
                  <span>malex.ops</span>
                </Dialog.Title>
                <Dialog.Close asChild>
                  <button
                    type="button"
                    aria-label="Close navigation"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-full text-on-rail hover:bg-primary-container cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rail-active"
                  >
                    <X className="h-5 w-5" aria-hidden="true" />
                  </button>
                </Dialog.Close>
              </div>

              <div className="mb-4 space-y-3">
                <WorkspaceSwitcher onNavigate={() => setOpen(false)} />
                <StatusChip up={up} total={total} suffix="up" />
              </div>

              <nav aria-label="Mobile navigation" className="flex-1 space-y-5 overflow-y-auto">
                {isBooth ? (
                  <div className="space-y-1">
                    <p className="px-3 pb-1 text-label-sm uppercase tracking-wider text-rail-muted">Booth</p>
                    <ul className="space-y-1">
                      {BOOTH_NAV_ITEMS.map((item) => {
                        const Icon = item.icon;
                        const active = activeBoothTab === item.tab;
                        return (
                          <li key={item.tab}>
                            <Link
                              to="/booth"
                              search={item.tab === "overview" ? {} : { tab: item.tab }}
                              onClick={() => setOpen(false)}
                              aria-current={active ? "page" : undefined}
                              className={[
                                "flex min-h-11 items-center justify-between rounded-full px-3 py-2 text-label-lg",
                                active
                                  ? "bg-rail-active text-on-rail-active"
                                  : "text-on-rail hover:bg-primary-container",
                              ].join(" ")}
                            >
                              <span className="flex items-center gap-3">
                                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                                <span>{item.label}</span>
                              </span>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : (
                  NAV_GROUPS.map((group) => (
                    <div key={group} className="space-y-1">
                      <p className="px-3 pb-1 text-label-sm uppercase tracking-wider text-rail-muted">{group}</p>
                      <ul className="space-y-1">
                        {OPS_NAV_ITEMS.filter((item) => item.group === group).map((item) => {
                          const Icon = item.icon;
                          const active = pathname === item.to;
                          const badge = item.badgeKey === "logsWarn1h" && logsWarn1h > 0 ? logsWarn1h : null;
                          return (
                            <li key={item.to}>
                              <Link
                                to={item.to}
                                onClick={() => setOpen(false)}
                                aria-current={active ? "page" : undefined}
                                className={[
                                  "flex min-h-11 items-center justify-between rounded-full px-3 py-2 text-label-lg",
                                  active
                                    ? "bg-rail-active text-on-rail-active"
                                    : "text-on-rail hover:bg-primary-container",
                                ].join(" ")}
                              >
                                <span className="flex items-center gap-3">
                                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                                  <span>{item.label}</span>
                                </span>
                                {badge !== null ? (
                                  <span className="num rounded-full bg-card-amber px-2 py-0.5 text-mono-sm text-on-card">
                                    {badge}
                                  </span>
                                ) : null}
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))
                )}
              </nav>

              <div className="border-t border-primary-container pt-4">
                {viewerEmail ? (
                  <p className="num mb-2 truncate text-mono-sm text-rail-muted">{maskEmail(viewerEmail)}</p>
                ) : null}
                <a
                  href="/cdn-cgi/access/logout"
                  className="flex min-h-11 items-center gap-2 text-label-sm text-rail-muted hover:text-on-rail"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  <span>Lock session</span>
                </a>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </div>
    </header>
  );
}
