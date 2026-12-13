import type { FirewallRule, WgPeer } from "@contract";
import { RefreshCw } from "lucide-react";
import { POLL_MS, useGetNetworkQuery, useGetSettingsQuery, useGetSummaryQuery, usePollInterval } from "@/app/opsApi";
import { fmtBytes, fmtUptimeSec } from "@/lib/format";
import { PageHeader } from "@/shell/PageHeader";
import { Badge, type BadgeTone } from "@/ui/Badge";
import { BentoCard } from "@/ui/BentoCard";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Mono } from "@/ui/Mono";
import { SectionState } from "@/ui/SectionState";

const WG_CONNECTED_SEC = 180;
const WG_IDLE_SEC = 3 * 3600;

export function peerState(peer: WgPeer): { label: "connected" | "idle" | "down"; tone: BadgeTone } {
  if (peer.latestHandshakeSec !== null && peer.latestHandshakeSec < WG_CONNECTED_SEC) {
    return { label: "connected", tone: "success" };
  }
  if (peer.latestHandshakeSec !== null && peer.latestHandshakeSec < WG_IDLE_SEC) {
    return { label: "idle", tone: "warning" };
  }
  return { label: "down", tone: "error" };
}

function firewallActionTone(action: FirewallRule["action"]): BadgeTone {
  if (action === "allow") return "success";
  if (action === "limit") return "warning";
  return "error";
}

export function NetworkView() {
  const pollMs = usePollInterval(POLL_MS.network);
  const {
    data: section,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useGetNetworkQuery(undefined, { pollingInterval: pollMs });
  const { data: settings } = useGetSettingsQuery();
  const { data: summary } = useGetSummaryQuery();

  const tlsWarnDays = settings?.policy.tlsWarnDays ?? 30;
  const seedboxRtt = summary?.nodes.find((n) => n.kind === "seedbox")?.latencyMs ?? null;
  const nowSec = Math.floor(Date.now() / 1000);

  return (
    <div className="space-y-gutter-xl">
      <PageHeader
        title="Network & WireGuard"
        description="WireGuard mesh peers, firewall rules, Fail2ban jails, and TLS certificates."
        actions={
          <Button variant="secondary" icon={RefreshCw} busy={isFetching} onClick={() => void refetch()}>
            Verify handshake
          </Button>
        }
      />

      <SectionState section={section} isLoading={isLoading} error={error} title="Network telemetry">
        {(net) => {
          const peers = net.wg?.peers ?? [];
          const connectedCount = peers.filter((p) => peerState(p).label === "connected").length;
          const allowedPorts = (net.firewall?.rules ?? [])
            .filter((r) => r.action === "allow" || r.action === "limit")
            .map((r) => `${r.port}/${r.proto}`)
            .join(", ");
          const totalBannedNow = net.fail2ban.reduce((acc, j) => acc + j.banned, 0);
          const jailNames = net.fail2ban.map((j) => j.name).join(", ");

          return (
            <div className="space-y-gutter-xl">
              <div className="grid grid-cols-1 gap-gutter-xl md:grid-cols-3">
                <BentoCard tone="amber" title="WireGuard">
                  <p className="num text-display-lg">
                    {connectedCount} / {peers.length} peers
                  </p>
                  <p className="text-body-sm opacity-80">
                    Seedbox RTT: <Mono size="sm">{seedboxRtt !== null ? `${seedboxRtt} ms` : "—"}</Mono>
                  </p>
                </BentoCard>

                <BentoCard tone="lilac" title="Firewall">
                  <p className="text-display-lg font-display uppercase">
                    {net.firewall ? net.firewall.defaultIncoming : "—"}
                  </p>
                  <p className="num text-mono-sm opacity-80 truncate">{allowedPorts || "No allowed rules reported"}</p>
                </BentoCard>

                <BentoCard tone="olive" title="Fail2ban">
                  <p className="num text-display-lg">{totalBannedNow}</p>
                  <p className="text-body-sm opacity-80 truncate">
                    {jailNames ? `Active bans (${jailNames})` : "No jails reported"}
                  </p>
                </BentoCard>
              </div>

              <div className="grid grid-cols-1 gap-gutter-xl xl:grid-cols-12">
                <div className="space-y-gutter-xl xl:col-span-7">
                  <Card
                    title="WireGuard mesh"
                    actions={
                      net.wg ? (
                        <Badge tone="neutral">
                          <Mono size="sm">{net.wg.iface}</Mono>
                        </Badge>
                      ) : null
                    }
                  >
                    {peers.length > 0 ? (
                      <ul className="divide-y divide-outline-variant">
                        {peers.map((peer) => {
                          const st = peerState(peer);
                          return (
                            <li
                              key={`${peer.name}-${peer.allowedIps}`}
                              className="flex flex-wrap items-center justify-between gap-gutter-md py-3 first:pt-0 last:pb-0"
                            >
                              <div className="min-w-0">
                                <p className="text-title-md text-on-surface">{peer.name}</p>
                                <Mono size="sm" className="text-on-surface-variant">
                                  {peer.allowedIps}
                                </Mono>
                              </div>
                              <div className="flex flex-wrap items-center gap-gutter-md">
                                <div className="text-right">
                                  <p className="num text-mono-sm text-on-surface">
                                    {peer.latestHandshakeSec !== null
                                      ? `${fmtUptimeSec(peer.latestHandshakeSec)} ago`
                                      : "No handshake"}
                                  </p>
                                  <p className="num text-mono-sm text-on-surface-variant">
                                    RX {fmtBytes(peer.rxBytes)} · TX {fmtBytes(peer.txBytes)}
                                  </p>
                                </div>
                                <Badge tone={st.tone}>{st.label}</Badge>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <p className="text-body-md text-on-surface-variant">No WireGuard peers reported.</p>
                    )}
                  </Card>

                  <Card title="Fail2ban">
                    {net.fail2ban.length > 0 ? (
                      <ul className="divide-y divide-outline-variant">
                        {net.fail2ban.map((jail) => (
                          <li
                            key={jail.name}
                            className="flex items-center justify-between gap-gutter-md py-2.5 first:pt-0 last:pb-0"
                          >
                            <div>
                              <p className="num text-mono-md text-on-surface">{jail.name}</p>
                              <p className="text-body-sm text-on-surface-variant">
                                Total banned: <Mono size="sm">{jail.totalBanned}</Mono>
                              </p>
                            </div>
                            <Badge tone={jail.banned > 0 ? "warning" : "success"}>
                              <Mono size="sm">{jail.banned} banned</Mono>
                            </Badge>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-body-md text-on-surface-variant">No Fail2ban jails reported.</p>
                    )}
                  </Card>
                </div>

                <div className="xl:col-span-5">
                  <Card title="Firewall rules & TLS certs">
                    <div className="space-y-gutter-lg">
                      <div className="space-y-2">
                        <h3 className="text-label-lg text-on-surface">Firewall rules</h3>
                        {net.firewall && net.firewall.rules.length > 0 ? (
                          <ul className="divide-y divide-outline-variant">
                            {net.firewall.rules.map((rule) => (
                              <li
                                key={`${rule.port}-${rule.proto}-${rule.action}`}
                                className="flex items-center justify-between gap-gutter-sm py-2 first:pt-0 last:pb-0"
                              >
                                <div className="min-w-0">
                                  <Mono size="sm" className="text-on-surface">
                                    {rule.port}/{rule.proto}
                                  </Mono>
                                  {rule.comment ? (
                                    <p className="truncate text-body-sm text-on-surface-variant">{rule.comment}</p>
                                  ) : null}
                                </div>
                                <Badge tone={firewallActionTone(rule.action)}>{rule.action.toUpperCase()}</Badge>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-body-sm text-on-surface-variant">No firewall rules reported.</p>
                        )}
                      </div>

                      <div className="space-y-2 border-t border-outline-variant pt-gutter-md">
                        <h3 className="text-label-lg text-on-surface">TLS certificates</h3>
                        {net.certs.length > 0 ? (
                          <ul className="divide-y divide-outline-variant">
                            {net.certs.map((cert) => {
                              const daysLeft = Math.max(0, Math.round((cert.expiresAt - nowSec) / 86_400));
                              const tone: BadgeTone = daysLeft <= tlsWarnDays ? "warning" : "success";
                              return (
                                <li
                                  key={cert.host}
                                  className="flex items-center justify-between gap-gutter-sm py-2 first:pt-0 last:pb-0"
                                >
                                  <Mono size="sm" className="truncate text-on-surface">
                                    {cert.host}
                                  </Mono>
                                  <Badge tone={tone}>
                                    <Mono size="sm">{daysLeft}d left</Mono>
                                  </Badge>
                                </li>
                              );
                            })}
                          </ul>
                        ) : (
                          <p className="text-body-sm text-on-surface-variant">No certificates reported.</p>
                        )}
                      </div>
                    </div>
                  </Card>
                </div>
              </div>
            </div>
          );
        }}
      </SectionState>
    </div>
  );
}

export default NetworkView;
