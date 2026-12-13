import type { NodeSummary, Scope } from "../contract/v2";

export interface NodeConfig {
  id: string;
  label: string;
  kind: NodeSummary["kind"];
  scopes: string[];
  source: {
    probe?: string;
    heartbeat?: string;
  };
}

const VALID_KINDS = new Set<NodeSummary["kind"]>(["vps", "seedbox", "site", "probe"]);

export function parseNodesConfig(rawJson?: string, primaryNodeId = "vps"): NodeConfig[] {
  const fallback: NodeConfig[] = [
    {
      id: primaryNodeId,
      label: primaryNodeId,
      kind: "vps",
      scopes: ["vps"],
      source: { heartbeat: primaryNodeId },
    },
  ];
  if (!rawJson?.trim()) return fallback;
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!Array.isArray(parsed)) return fallback;
    const out: NodeConfig[] = [];
    for (const item of parsed.slice(0, 32)) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === "string" ? rec.id.trim().slice(0, 64) : "";
      const label = typeof rec.label === "string" ? rec.label.trim().slice(0, 64) : id;
      if (!id || !label) continue;
      const kind = VALID_KINDS.has(rec.kind as NodeSummary["kind"]) ? (rec.kind as NodeSummary["kind"]) : "vps";
      const scopes = Array.isArray(rec.scopes)
        ? rec.scopes.filter((s): s is string => typeof s === "string" && s.trim().length > 0).map((s) => s.trim())
        : [];
      const srcRaw =
        rec.source && typeof rec.source === "object" && !Array.isArray(rec.source)
          ? (rec.source as Record<string, unknown>)
          : {};
      const source: NodeConfig["source"] = {};
      if (typeof srcRaw.probe === "string" && srcRaw.probe.trim()) {
        source.probe = srcRaw.probe.trim();
      }
      if (typeof srcRaw.heartbeat === "string" && srcRaw.heartbeat.trim()) {
        source.heartbeat = srcRaw.heartbeat.trim();
      }
      out.push({ id, label, kind, scopes, source });
    }
    return out.length > 0 ? out : fallback;
  } catch {
    return fallback;
  }
}

export function parseScopesConfig(rawJson?: string): Scope[] {
  if (!rawJson?.trim()) return [];
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: Scope[] = [];
    for (const item of parsed.slice(0, 16)) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === "string" ? rec.id.trim().slice(0, 64) : "";
      const label = typeof rec.label === "string" ? rec.label.trim().slice(0, 64) : id;
      if (!id || !label) continue;
      out.push({ id, label });
    }
    return out;
  } catch {
    return [];
  }
}

export function parseMuuviesUrl(raw?: string): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

export function parseTlsWarnDays(raw?: string): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1 || n > 365) {
    return 30;
  }
  return Math.round(n);
}
