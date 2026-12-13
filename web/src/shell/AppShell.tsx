import { RefreshCw } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useDispatch } from "react-redux";
import { opsApi, POLL_MS, useGetSummaryQuery, usePollInterval } from "@/app/opsApi";
import type { AppDispatch } from "@/app/store";
import { fmtUtcClock } from "@/lib/format";
import { Button } from "@/ui/Button";
import { MobileTopBar } from "./MobileTopBar";
import { Rail } from "./Rail";
import { ScopePills } from "./ScopePills";
import { SessionBanner } from "./SessionBanner";
import { ThemeToggle } from "./ThemeToggle";

const DESKTOP_BREAKPOINT = 1024;

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window === "undefined" ? true : window.innerWidth >= DESKTOP_BREAKPOINT,
  );

  useEffect(() => {
    const onResize = () => {
      setIsDesktop(window.innerWidth >= DESKTOP_BREAKPOINT);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  return isDesktop;
}

export interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const isDesktop = useIsDesktop();
  const dispatch = useDispatch<AppDispatch>();
  const pollingInterval = usePollInterval(POLL_MS.summary);
  const { data: summary, isFetching } = useGetSummaryQuery(undefined, { pollingInterval });

  const up = summary?.status.up ?? 0;
  const total = summary?.status.total ?? 0;
  const scopes = summary?.scopes ?? [];
  const logsWarn1h = summary?.logs.data?.warn1h ?? 0;
  const viewerEmail = summary?.viewer.email;
  const syncedText = summary?.generatedAt ? `Synced ${fmtUtcClock(summary.generatedAt)}` : "Synced —";

  const handleRefresh = () => {
    dispatch(
      opsApi.util.invalidateTags([
        "Summary",
        "Node",
        "Containers",
        "Network",
        "Seedbox",
        "Backups",
        "Jobs",
        "Updates",
        "Incidents",
        "Actions",
      ]),
    );
  };

  return (
    <div className="flex min-h-screen flex-col bg-surface text-on-surface lg:flex-row">
      {isDesktop ? (
        <Rail up={up} total={total} logsWarn1h={logsWarn1h} viewerEmail={viewerEmail} />
      ) : (
        <MobileTopBar up={up} total={total} logsWarn1h={logsWarn1h} viewerEmail={viewerEmail} />
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <SessionBanner />

        <div className="flex flex-wrap items-center justify-between gap-gutter-md border-b border-outline-variant px-page-margin py-gutter-md">
          <ScopePills scopes={scopes} />
          <div className="flex items-center gap-gutter-sm">
            <span className="num hidden text-mono-sm text-on-surface-variant sm:inline">{syncedText}</span>
            <Button
              variant="icon"
              icon={RefreshCw}
              aria-label="Refresh data"
              busy={isFetching}
              onClick={handleRefresh}
            />
            {isDesktop ? <ThemeToggle /> : null}
          </div>
        </div>

        <main className="mx-auto w-full max-w-workspace-2k 4k:max-w-workspace-4k flex-1 px-page-margin py-gutter-xl">
          {children}
        </main>
      </div>
    </div>
  );
}
