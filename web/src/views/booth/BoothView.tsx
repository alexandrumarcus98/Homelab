import { Link, useRouterState } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { POLL_MS, useGetSeedboxQuery, useGetSettingsQuery, usePollInterval } from "@/app/opsApi";
import { useAction } from "@/app/useAction";
import { fmtBytes, fmtRate, isSafeHttpUrl } from "@/lib/format";
import { BOOTH_NAV_ITEMS, type BoothTabId } from "@/shell/nav";
import { PageHeader } from "@/shell/PageHeader";
import { BentoCard } from "@/ui/BentoCard";
import { SectionState } from "@/ui/SectionState";
import { SeedboxMaintenanceCard, SeedboxQueueSection, SeedboxServicesCard } from "@/views/seedbox/SeedboxView";
import { BoothUsersCard } from "@/views/settings/SettingsView";

const VALID_TABS = new Set<BoothTabId>(["overview", "queue", "services", "users"]);

export function BoothView() {
  const rawTab = useRouterState({
    select: (s) => {
      const search = s.location.search as Record<string, unknown>;
      return typeof search.tab === "string" ? search.tab : "overview";
    },
  });
  const activeTab: BoothTabId = VALID_TABS.has(rawTab as BoothTabId) ? (rawTab as BoothTabId) : "overview";

  const pollMs = usePollInterval(POLL_MS.seedbox);
  const {
    data: seedboxSection,
    isLoading: seedboxLoading,
    error: seedboxError,
  } = useGetSeedboxQuery(undefined, { pollingInterval: pollMs });
  const { data: settings, isLoading: settingsLoading, error: settingsError } = useGetSettingsQuery();
  const action = useAction();

  const boothUrl = settings?.links.boothUrl ?? null;
  const safeBoothUrl = boothUrl && isSafeHttpUrl(boothUrl) ? boothUrl : null;

  return (
    <div className="space-y-gutter-xl">
      <PageHeader
        title="Booth Workspace"
        description="Media transfer status, *arr service health, queue maintenance, and Booth users."
        actions={
          safeBoothUrl ? (
            <a
              href={safeBoothUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-label-lg text-on-primary hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <span>Open media</span>
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          ) : null
        }
      />

      <nav
        aria-label="Booth workspace sections"
        className="inline-flex flex-wrap rounded-full bg-surface-container p-1"
      >
        {BOOTH_NAV_ITEMS.map((item) => {
          const active = activeTab === item.tab;
          return (
            <Link
              key={item.tab}
              to="/booth"
              search={item.tab === "overview" ? {} : { tab: item.tab }}
              aria-current={active ? "page" : undefined}
              className={[
                "rounded-full px-4 py-1.5 text-label-sm transition-colors duration-(--dur-state-change)",
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                active ? "bg-primary text-on-primary" : "text-on-surface-variant hover:text-on-surface",
              ].join(" ")}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>

      {activeTab === "overview" ? (
        <SectionState section={seedboxSection} isLoading={seedboxLoading} error={seedboxError} title="Booth overview">
          {(snap) => {
            const okServices = snap.services.filter((s) => s.ok).length;
            const totalIssues = snap.maintenance.stalled + snap.maintenance.arrWarnings + snap.maintenance.duplicates;
            return (
              <div className="space-y-gutter-xl">
                <div className="grid grid-cols-1 gap-gutter-xl sm:grid-cols-2 xl:grid-cols-4">
                  <BentoCard tone="amber" title="Transfer">
                    <p className="num text-headline-lg">↓ {fmtRate(snap.downBps)}</p>
                    <p className="num text-mono-sm opacity-80">↑ {fmtRate(snap.upBps)}</p>
                  </BentoCard>

                  <BentoCard tone="lilac" title="Active torrents">
                    <p className="num text-display-lg">{snap.activeTorrents}</p>
                    <p className="num text-mono-sm opacity-80">
                      {snap.freeBytes !== null ? `${fmtBytes(snap.freeBytes)} free` : "Free space unknown"}
                    </p>
                  </BentoCard>

                  <BentoCard tone="olive" title="*arr health">
                    <p className="num text-display-lg">
                      {okServices} / {snap.services.length}
                    </p>
                    <p className="text-body-sm opacity-80">services healthy</p>
                  </BentoCard>

                  <BentoCard tone="sky" title="Maintenance">
                    <p className="num text-display-lg">{totalIssues}</p>
                    <p className="text-body-sm opacity-80">stalled, warnings & duplicates</p>
                  </BentoCard>
                </div>

                <div className="grid grid-cols-1 gap-gutter-xl xl:grid-cols-12">
                  <div className="xl:col-span-6">
                    <SeedboxServicesCard services={snap.services} />
                  </div>
                  <div className="xl:col-span-6">
                    <SeedboxMaintenanceCard maintenance={snap.maintenance} onAction={action.start} />
                  </div>
                </div>
              </div>
            );
          }}
        </SectionState>
      ) : null}

      {activeTab === "queue" ? (
        <SectionState section={seedboxSection} isLoading={seedboxLoading} error={seedboxError} title="Booth queue">
          {(snap) => <SeedboxQueueSection queue={snap.queue} boothUrl={boothUrl} onAction={action.start} />}
        </SectionState>
      ) : null}

      {activeTab === "services" ? (
        <SectionState section={seedboxSection} isLoading={seedboxLoading} error={seedboxError} title="Booth services">
          {(snap) => (
            <div className="grid grid-cols-1 gap-gutter-xl xl:grid-cols-12">
              <div className="xl:col-span-6">
                <SeedboxServicesCard services={snap.services} />
              </div>
              <div className="xl:col-span-6">
                <SeedboxMaintenanceCard maintenance={snap.maintenance} onAction={action.start} />
              </div>
            </div>
          )}
        </SectionState>
      ) : null}

      {activeTab === "users" ? (
        <BoothUsersCard
          section={settings?.boothUsers}
          isLoading={settingsLoading}
          error={settingsError}
          boothUrl={boothUrl}
        />
      ) : null}

      {action.dialog}
    </div>
  );
}

export default BoothView;
