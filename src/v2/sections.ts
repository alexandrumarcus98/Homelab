import type { SectionName } from "../agent/sections";
import type { Section } from "../contract/v2";

export const DEFAULT_SECTION_STALE_SEC = 900;

interface SnapshotRow {
  payload_json: string;
  collected_at: number;
  received_at: number;
}

export async function readSection<T>(
  db: D1Database,
  nodeId: string,
  section: SectionName,
  nowSec: number,
  staleSec = DEFAULT_SECTION_STALE_SEC,
): Promise<Section<T>> {
  const row = await db
    .prepare("SELECT payload_json, collected_at, received_at FROM ops_snapshots WHERE node_id = ? AND section = ?")
    .bind(nodeId, section)
    .first<SnapshotRow>();

  if (!row) {
    return {
      available: false,
      updatedAt: null,
      data: null,
      reason: "no_agent",
    };
  }

  const updatedAt = Math.min(row.collected_at, row.received_at);

  let parsed: T | null = null;
  try {
    parsed = JSON.parse(row.payload_json) as T;
  } catch {
    return {
      available: false,
      updatedAt,
      data: null,
      reason: "no_agent",
    };
  }

  if (nowSec - row.received_at > staleSec) {
    return {
      available: false,
      updatedAt,
      data: parsed,
      reason: "stale",
    };
  }

  return {
    available: true,
    updatedAt,
    data: parsed,
  };
}
