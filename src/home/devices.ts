import { jsonResponse } from "../auth";
import type {
  HomeDevice,
  HomeDeviceHistory,
  HomeDeviceKind,
  HomeDevicesSnapshot,
  HomeDevicesView,
  HomeDeviceView,
  Section,
} from "../contract/v2";
import type { Env } from "../types";

/** Fixed node/section the home agent writes to in `ops_snapshots` (the agent cannot choose another). */
export const HOME_NODE_ID = "home";
export const HOME_SECTION = "devices";
export const MAX_HOME_BODY_BYTES = 65_536;
export const MAX_HOME_DEVICES = 200;

const KINDS: readonly HomeDeviceKind[] = ["phone", "tv", "computer", "appliance", "network", "iot", "unknown"];
const VIAS = ["arp", "mdns", "bluetooth"] as const;
export const HOME_DEVICE_ID_RE = /^[a-f0-9]{8,32}$/;
const ID_RE = HOME_DEVICE_ID_RE;

const HOUR = 3600;
const DAY = 86_400;
/** Hours of presence the detail view shows (7 days). */
export const HISTORY_HOURS = 168;
/** Presence rows older than this many days are pruned by the cron. */
export const PRESENCE_KEEP_DAYS = 8;
/** Devices not seen for this long are forgotten (the agent itself forgets after 30 days). */
export const DEVICE_FORGET_DAYS = 90;
/** D1 allows at most 100 bound parameters per statement. */
const ROWS_PER_STATEMENT = 30;

function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== "string") {
    return null;
  }
  // biome-ignore lint/suspicious/noControlCharactersInRegex: strip control characters from device names
  const t = v.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return t ? t.slice(0, max) : null;
}

export function validateDevices(raw: unknown, nowSec: number): HomeDevicesSnapshot | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  const seen = new Set<string>();
  const devices: HomeDevice[] = [];
  for (const item of raw.slice(0, MAX_HOME_DEVICES)) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const d = item as Record<string, unknown>;
    const id = typeof d.id === "string" ? d.id.toLowerCase() : "";
    if (!ID_RE.test(id) || seen.has(id)) {
      continue;
    }
    seen.add(id);
    const kind = KINDS.includes(d.kind as HomeDeviceKind) ? (d.kind as HomeDeviceKind) : "unknown";
    const name = cleanText(d.name, 60) ?? "Unnamed device";
    // Older agents do not send `named`; their unnamed devices are called "Unknown device xxxx".
    const named = typeof d.named === "boolean" ? d.named : !/^(unknown|unnamed) device\b/i.test(name);
    const via = (VIAS as readonly unknown[]).includes(d.via) ? (d.via as HomeDevice["via"]) : "arp";
    const lastSeen =
      typeof d.last_seen === "number" && Number.isFinite(d.last_seen) && d.last_seen > 0
        ? Math.min(nowSec, Math.round(d.last_seen))
        : null;
    devices.push({
      id,
      name,
      kind,
      vendor: cleanText(d.vendor, 40),
      online: d.online === true,
      lastSeenAt: lastSeen,
      via,
      named,
    });
  }
  return { devices };
}

export async function handleIngestDevices(parsed: unknown, env: Env, nowSec: number): Promise<Response> {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return jsonResponse({ error: "Invalid payload" }, 400);
  }
  const body = parsed as Record<string, unknown>;
  if (body.schema_version !== 1) {
    return jsonResponse({ error: "Unsupported schema_version" }, 400);
  }
  const snapshot = validateDevices(body.devices, nowSec);
  if (!snapshot) {
    return jsonResponse({ error: "Missing devices array" }, 400);
  }
  const collectedAt =
    typeof body.collected_at === "number" && Number.isFinite(body.collected_at) && body.collected_at > 0
      ? Math.min(nowSec, Math.round(body.collected_at))
      : nowSec;

  await env.DB.prepare(
    `INSERT INTO ops_snapshots (node_id, section, payload_json, collected_at, received_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(node_id, section) DO UPDATE SET
       payload_json = excluded.payload_json,
       collected_at = excluded.collected_at,
       received_at = excluded.received_at`,
  )
    .bind(HOME_NODE_ID, HOME_SECTION, JSON.stringify(snapshot), collectedAt, nowSec)
    .run();

  await recordPresence(env.DB, snapshot.devices, nowSec);

  return jsonResponse({ ok: true, devices: snapshot.devices.length, recordedAt: nowSec }, 202);
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

/**
 * Remember first-seen dates and set this hour's presence bit for online devices.
 * Both upserts only write when something changed, so a report every minute costs about
 * one write per online device per hour.
 */
export async function recordPresence(db: D1Database, devices: HomeDevice[], nowSec: number): Promise<void> {
  if (devices.length === 0) {
    return;
  }
  const hourNow = Math.floor(nowSec / HOUR);
  const existing = await db.prepare("SELECT COUNT(*) AS n FROM home_devices").first<{ n: number }>();
  // The very first report sets the baseline: everything already on the network is not "new".
  const firstSeen = (existing?.n ?? 0) === 0 ? 0 : nowSec;

  const statements: D1PreparedStatement[] = [];
  for (const group of chunk(devices, ROWS_PER_STATEMENT)) {
    const values = group.map(() => "(?, ?, ?)").join(", ");
    const params = group.flatMap((d) => {
      const seenHour = d.online || d.lastSeenAt === null ? hourNow : Math.floor(d.lastSeenAt / HOUR);
      return [d.id, firstSeen, seenHour];
    });
    statements.push(
      db
        .prepare(
          `INSERT INTO home_devices (id, first_seen_at, last_seen_hour) VALUES ${values}
           ON CONFLICT(id) DO UPDATE SET last_seen_hour = excluded.last_seen_hour
           WHERE excluded.last_seen_hour > home_devices.last_seen_hour`,
        )
        .bind(...params),
    );
  }

  const day = Math.floor(hourNow / 24);
  const bit = 2 ** (hourNow % 24);
  for (const group of chunk(
    devices.filter((d) => d.online),
    ROWS_PER_STATEMENT,
  )) {
    const values = group.map(() => "(?, ?, ?)").join(", ");
    statements.push(
      db
        .prepare(
          `INSERT INTO home_device_presence (device_id, day, hours) VALUES ${values}
           ON CONFLICT(device_id, day) DO UPDATE SET hours = home_device_presence.hours | excluded.hours
           WHERE (home_device_presence.hours & excluded.hours) = 0`,
        )
        .bind(...group.flatMap((d) => [d.id, day, bit])),
    );
  }

  await db.batch(statements);
}

interface PresenceRow {
  device_id: string;
  day: number;
  hours: number;
}

/** device id -> (hour index -> online) lookup built from presence rows. */
function presenceLookup(rows: PresenceRow[]): Map<string, Map<number, number>> {
  const byDevice = new Map<string, Map<number, number>>();
  for (const row of rows) {
    let days = byDevice.get(row.device_id);
    if (!days) {
      days = new Map();
      byDevice.set(row.device_id, days);
    }
    days.set(row.day, row.hours);
  }
  return byDevice;
}

function wasOnline(days: Map<number, number> | undefined, hour: number): boolean {
  const mask = days?.get(Math.floor(hour / 24)) ?? 0;
  return Math.floor(mask / 2 ** (hour % 24)) % 2 === 1;
}

/** Offline now, but online in at least 80% of the hours since it first showed up this week (min. 24 h). */
export function isUsuallyOnline(days: Map<number, number> | undefined, hourNow: number): boolean {
  let first = -1;
  let onlineHours = 0;
  for (let h = hourNow - HISTORY_HOURS; h < hourNow; h += 1) {
    if (wasOnline(days, h)) {
      if (first < 0) {
        first = h;
      }
      onlineHours += 1;
    }
  }
  if (first < 0) {
    return false;
  }
  const span = hourNow - first;
  return span >= 24 && onlineHours / span >= 0.8;
}

/** The agent's latest report merged with first-seen dates and presence history. */
export async function readDevicesView(
  db: D1Database,
  section: Section<HomeDevicesSnapshot>,
  nowSec: number,
): Promise<Section<HomeDevicesView>> {
  if (!section.data) {
    return { ...section, data: null };
  }
  const hourNow = Math.floor(nowSec / HOUR);
  const fromDay = Math.floor((hourNow - HISTORY_HOURS) / 24);
  const [firstRows, presenceRows] = await Promise.all([
    db.prepare("SELECT id, first_seen_at FROM home_devices").all<{ id: string; first_seen_at: number }>(),
    db
      .prepare("SELECT device_id, day, hours FROM home_device_presence WHERE day >= ?")
      .bind(fromDay)
      .all<PresenceRow>(),
  ]);
  const firstSeen = new Map(firstRows.results.map((r) => [r.id, r.first_seen_at]));
  const presence = presenceLookup(presenceRows.results);

  const devices: HomeDeviceView[] = section.data.devices.map((d) => {
    const first = firstSeen.get(d.id);
    const firstSeenAt = first === undefined || first === 0 ? null : first;
    const days = presence.get(d.id);
    const presence24h: boolean[] = [];
    for (let h = hourNow - 23; h <= hourNow; h += 1) {
      presence24h.push(wasOnline(days, h));
    }
    return {
      ...d,
      named: d.named ?? true,
      firstSeenAt,
      isNew: firstSeenAt !== null && nowSec - firstSeenAt < DAY,
      usuallyOnline: !d.online && isUsuallyOnline(days, hourNow),
      presence24h,
    };
  });
  return { ...section, data: { devices } };
}

/** Hourly presence for one device over the last 7 days, or null when the Worker has never seen it. */
export async function readDeviceHistory(db: D1Database, id: string, nowSec: number): Promise<HomeDeviceHistory | null> {
  const device = await db
    .prepare("SELECT first_seen_at FROM home_devices WHERE id = ?")
    .bind(id)
    .first<{ first_seen_at: number }>();
  if (!device) {
    return null;
  }
  const hourNow = Math.floor(nowSec / HOUR);
  const fromHour = hourNow - HISTORY_HOURS + 1;
  const rows = await db
    .prepare("SELECT device_id, day, hours FROM home_device_presence WHERE device_id = ? AND day >= ?")
    .bind(id, Math.floor(fromHour / 24))
    .all<PresenceRow>();
  const days = presenceLookup(rows.results).get(id);
  const hours: boolean[] = [];
  for (let h = fromHour; h <= hourNow; h += 1) {
    hours.push(wasOnline(days, h));
  }
  return {
    id,
    firstSeenAt: device.first_seen_at === 0 ? null : device.first_seen_at,
    fromHour: fromHour * HOUR,
    hours,
  };
}

/** Statements the daily cron runs to keep home device history small. */
export function pruneHomeDevicesStatements(db: D1Database, nowSec: number): D1PreparedStatement[] {
  const hourNow = Math.floor(nowSec / HOUR);
  return [
    db.prepare("DELETE FROM home_device_presence WHERE day < ?").bind(Math.floor(hourNow / 24) - PRESENCE_KEEP_DAYS),
    db.prepare("DELETE FROM home_devices WHERE last_seen_hour < ?").bind(hourNow - DEVICE_FORGET_DAYS * 24),
  ];
}
