import type { BoothUser, HostUser, SettingsView } from "../contract/v2";
import { type Env, NODE_STALE_SEC } from "../types";
import { parseBoothUrl, parseTlsWarnDays } from "./config";
import { readSection } from "./sections";

export async function getSettingsView(env: Env, viewerEmail: string, nowSec: number): Promise<SettingsView> {
  const primaryNodeId = (env.PRIMARY_NODE_ID || "vps").trim() || "vps";
  const [hostUsers, boothUsers] = await Promise.all([
    readSection<HostUser[]>(env.DB, primaryNodeId, "host_users", nowSec),
    readSection<BoothUser[]>(env.DB, primaryNodeId, "booth_users", nowSec),
  ]);

  return {
    viewer: { email: viewerEmail },
    hostUsers,
    boothUsers,
    alerting: {
      healthchecks: Boolean(env.HEALTHCHECKS_API_KEY?.trim()),
      webhookConfigured: env.ALERT_WEBHOOK_CONFIGURED?.trim().toLowerCase() === "true",
    },
    policy: {
      tlsWarnDays: parseTlsWarnDays(env.TLS_WARN_DAYS),
      nodeStaleMin: Math.round(NODE_STALE_SEC / 60),
    },
    links: {
      boothUrl: parseBoothUrl(env.BOOTH_URL),
    },
  };
}
