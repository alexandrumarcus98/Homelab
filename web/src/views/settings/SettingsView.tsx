import type { BoothUser, Section } from "@contract";
import { ExternalLink, KeyRound, ShieldAlert } from "lucide-react";
import { useGetNetworkQuery, useGetSettingsQuery } from "@/app/opsApi";
import { isSafeHttpUrl } from "@/lib/format";
import { type ThemePref, useTheme } from "@/lib/theme";
import { PageHeader } from "@/shell/PageHeader";
import { Badge } from "@/ui/Badge";
import { BentoCard } from "@/ui/BentoCard";
import { Card } from "@/ui/Card";
import { Mono } from "@/ui/Mono";
import { SectionState } from "@/ui/SectionState";

function boothAdminUrl(boothUrl: string | null | undefined): string | null {
  if (!boothUrl || !isSafeHttpUrl(boothUrl)) return null;
  return `${boothUrl.replace(/\/+$/, "")}/admin`;
}

export interface BoothUsersCardProps {
  section: Section<BoothUser[]> | undefined;
  isLoading: boolean;
  error: unknown;
  boothUrl: string | null | undefined;
}

export function BoothUsersCard({ section, isLoading, error, boothUrl }: BoothUsersCardProps) {
  const manageUrl = boothAdminUrl(boothUrl);

  return (
    <SectionState section={section} isLoading={isLoading} error={error} title="Booth users & access">
      {(users) => (
        <Card
          title="Booth users & access"
          actions={
            manageUrl ? (
              <a
                href={manageUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-label-sm text-tertiary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary rounded-sm"
              >
                <span>Manage in Booth</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            ) : null
          }
        >
          {users.length > 0 ? (
            <ul className="divide-y divide-outline-variant">
              {users.map((u) => (
                <li
                  key={u.username}
                  className="flex flex-wrap items-center justify-between gap-gutter-sm py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <p className="text-title-md text-on-surface">{u.username}</p>
                    <p className="num text-mono-sm text-on-surface-variant">{u.emailMasked}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={u.role === "admin" ? "info" : "neutral"}>{u.role}</Badge>
                    <Badge tone="neutral">
                      <Mono size="sm">{u.passkeys}</Mono> passkeys
                    </Badge>
                    <Badge tone={u.active ? "success" : "neutral"}>{u.active ? "Active" : "Inactive"}</Badge>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-body-md text-on-surface-variant">No Booth users reported.</p>
          )}
        </Card>
      )}
    </SectionState>
  );
}

const THEME_OPTIONS: Array<{ value: ThemePref; label: string }> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Night Ops Dark" },
];

export function SettingsView() {
  const { data: settings, isLoading, error } = useGetSettingsQuery();
  const { data: netSection, isLoading: netLoading, error: netError } = useGetNetworkQuery();
  const { pref, setPref } = useTheme();

  const hostUsersList = settings?.hostUsers.data ?? [];
  const sudoCount = hostUsersList.filter((u) => u.sudo).length;
  const peerCount = netSection?.data?.wg?.peers.length ?? 0;

  return (
    <div className="space-y-gutter-xl">
      <PageHeader
        title="Settings & Security"
        description="Read-only host access, Booth accounts, alerting status, and appearance."
      />

      <p className="rounded-md border border-outline-variant bg-surface-low px-gutter-lg py-gutter-sm text-body-md text-on-surface-variant">
        Read-only: change these on the host or in Booth.
      </p>

      <div className="grid grid-cols-1 gap-gutter-xl md:grid-cols-3">
        <BentoCard tone="amber" title="Host users">
          <SectionState bare section={settings?.hostUsers} isLoading={isLoading} error={error}>
            {(users) => (
              <div>
                <p className="num text-display-lg">{users.length}</p>
                <p className="text-body-sm opacity-80">
                  <Mono size="sm">{sudoCount}</Mono> with sudo access
                </p>
              </div>
            )}
          </SectionState>
        </BentoCard>

        <BentoCard tone="lilac" title="WireGuard peers">
          <SectionState bare section={netSection} isLoading={netLoading} error={netError}>
            {() => (
              <div>
                <p className="num text-display-lg">{peerCount}</p>
                <p className="text-body-sm opacity-80">configured mesh peers</p>
              </div>
            )}
          </SectionState>
        </BentoCard>

        <BentoCard tone="olive" title="TLS warn threshold">
          <p className="num text-display-lg">{settings ? `${settings.policy.tlsWarnDays}d` : "—"}</p>
          <p className="text-body-sm opacity-80">
            Node stale threshold: <Mono size="sm">{settings ? `${settings.policy.nodeStaleMin}m` : "—"}</Mono>
          </p>
        </BentoCard>
      </div>

      <div className="grid grid-cols-1 gap-gutter-xl xl:grid-cols-12">
        <div className="space-y-gutter-xl xl:col-span-7">
          <SectionState section={settings?.hostUsers} isLoading={isLoading} error={error} title="Host users & SSH keys">
            {(users) => (
              <Card
                title="Host users & SSH keys"
                actions={<KeyRound className="h-4 w-4 text-on-surface-variant" aria-hidden="true" />}
              >
                {users.length > 0 ? (
                  <ul className="divide-y divide-outline-variant">
                    {users.map((u) => (
                      <li key={u.name} className="space-y-1.5 py-3 first:pt-0 last:pb-0">
                        <div className="flex items-center justify-between gap-2">
                          <Mono size="md" className="font-semibold text-on-surface">
                            {u.name}
                          </Mono>
                          <Badge tone={u.sudo ? "warning" : "neutral"}>{u.sudo ? "sudo" : "standard"}</Badge>
                        </div>
                        {u.keyFingerprints.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {u.keyFingerprints.map((fp) => (
                              <Mono
                                key={fp}
                                size="sm"
                                className="rounded-sm bg-surface-low px-2 py-0.5 text-on-surface-variant"
                              >
                                {fp}
                              </Mono>
                            ))}
                          </div>
                        ) : (
                          <p className="text-body-sm text-on-surface-variant">No authorized SSH keys.</p>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-body-md text-on-surface-variant">No host users reported.</p>
                )}
              </Card>
            )}
          </SectionState>

          <BoothUsersCard
            section={settings?.boothUsers}
            isLoading={isLoading}
            error={error}
            boothUrl={settings?.links.boothUrl}
          />
        </div>

        <div className="space-y-gutter-xl xl:col-span-5">
          <Card
            title="Alerting"
            actions={<ShieldAlert className="h-4 w-4 text-on-surface-variant" aria-hidden="true" />}
          >
            <dl className="divide-y divide-outline-variant">
              <div className="flex items-center justify-between py-2.5 first:pt-0">
                <dt className="text-body-md text-on-surface">Healthchecks.io</dt>
                <dd>
                  <Badge tone={settings?.alerting.healthchecks ? "success" : "neutral"}>
                    {settings?.alerting.healthchecks ? "Connected" : "Not configured"}
                  </Badge>
                </dd>
              </div>
              <div className="flex items-center justify-between py-2.5 last:pb-0">
                <dt className="text-body-md text-on-surface">Alert webhook</dt>
                <dd>
                  <Badge tone={settings?.alerting.webhookConfigured ? "success" : "neutral"}>
                    {settings?.alerting.webhookConfigured ? "Configured" : "Not configured"}
                  </Badge>
                </dd>
              </div>
            </dl>
          </Card>

          <Card title="Appearance">
            <div className="space-y-gutter-sm">
              <p className="text-body-sm text-on-surface-variant">
                Choose how Malex Ops adapts to your display. Saved locally in this browser.
              </p>
              <fieldset
                aria-label="Theme appearance"
                className="m-0 grid grid-cols-3 rounded-full border-0 bg-surface-container p-1"
              >
                {THEME_OPTIONS.map((opt) => {
                  const selected = pref === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={[
                        "rounded-full px-3 py-2 text-center text-label-sm cursor-pointer transition-colors duration-(--dur-state-change)",
                        "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary",
                        selected ? "bg-primary text-on-primary" : "text-on-surface-variant hover:text-on-surface",
                      ].join(" ")}
                    >
                      <input
                        type="radio"
                        name="theme-appearance"
                        value={opt.value}
                        checked={selected}
                        onChange={() => setPref(opt.value)}
                        className="sr-only"
                      />
                      <span>{opt.label}</span>
                    </label>
                  );
                })}
              </fieldset>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default SettingsView;
