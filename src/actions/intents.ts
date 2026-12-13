import { ACTION_RULES, type ActionIntent, type ActionKind, type ActionStatus } from "../contract/v2";

const INTENT_TTL_SEC = 120;
const RATE_LIMIT_WINDOW_SEC = 600;
const RATE_LIMIT_MAX_INTENTS = 10;

interface CommandRow {
  id: string;
  kind: string;
  target: string;
  params_json: string;
  status: string;
  requested_by: string;
  created_at: number;
  intent_expires_at: number;
  confirmed_at: number | null;
  claimed_at: number | null;
  finished_at: number | null;
  exit_code: number | null;
  output: string | null;
}

function rowToActionStatus(row: CommandRow): ActionStatus {
  return {
    id: row.id,
    kind: row.kind as ActionKind,
    target: row.target,
    status: row.status as ActionStatus["status"],
    requestedBy: row.requested_by,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
    exitCode: row.exit_code,
    output: row.output,
  };
}

async function writeAudit(
  db: D1Database,
  actor: string,
  action: string,
  target: string,
  detail: Record<string, unknown>,
  nowSec: number,
): Promise<void> {
  await db
    .prepare("INSERT INTO audit_log (actor, action, target, detail_json, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(actor, action, target, JSON.stringify(detail), nowSec)
    .run();
}

export type CreateIntentResult =
  | { ok: true; status: 201; data: ActionIntent }
  | { ok: false; status: 400 | 429; error: string };

export async function createIntent(
  db: D1Database,
  rawBody: unknown,
  actorEmail: string,
  nowSec: number,
): Promise<CreateIntentResult> {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return { ok: false, status: 400, error: "Invalid request body" };
  }
  const body = rawBody as Record<string, unknown>;
  const kind = typeof body.kind === "string" ? body.kind.trim() : "";
  if (!Object.hasOwn(ACTION_RULES, kind)) {
    return { ok: false, status: 400, error: "Unsupported action kind" };
  }
  const actionKind = kind as ActionKind;
  const rule = ACTION_RULES[actionKind];

  const target = typeof body.target === "string" ? body.target.trim() : "";
  if (!rule.targetPattern.test(target)) {
    return { ok: false, status: 400, error: "Invalid action target" };
  }

  const params: Record<string, string> = {};
  if (body.params !== undefined) {
    if (!body.params || typeof body.params !== "object" || Array.isArray(body.params)) {
      return { ok: false, status: 400, error: "Invalid params" };
    }
    for (const [k, v] of Object.entries(body.params as Record<string, unknown>).slice(0, 8)) {
      const cleanK = k.trim().slice(0, 32);
      if (!cleanK || typeof v !== "string") continue;
      params[cleanK] = v.trim().slice(0, 128);
    }
  }

  const rateRow = await db
    .prepare("SELECT COUNT(*) AS cnt FROM ops_commands WHERE requested_by = ? AND created_at >= ?")
    .bind(actorEmail, nowSec - RATE_LIMIT_WINDOW_SEC)
    .first<{ cnt: number }>();

  if ((rateRow?.cnt ?? 0) >= RATE_LIMIT_MAX_INTENTS) {
    await writeAudit(db, actorEmail, "intent.create", target, { kind: actionKind, result: "rate_limited" }, nowSec);
    return { ok: false, status: 429, error: "Too many action intents; wait before trying again" };
  }

  const intentId = crypto.randomUUID();
  const expiresAt = nowSec + INTENT_TTL_SEC;

  await db.batch([
    db
      .prepare(
        `INSERT INTO ops_commands (id, kind, target, params_json, status, requested_by, created_at, intent_expires_at)
         VALUES (?, ?, ?, ?, 'intent', ?, ?, ?)`,
      )
      .bind(intentId, actionKind, target, JSON.stringify(params), actorEmail, nowSec, expiresAt),
    db
      .prepare("INSERT INTO audit_log (actor, action, target, detail_json, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(
        actorEmail,
        "intent.create",
        target,
        JSON.stringify({ kind: actionKind, intentId, result: "created" }),
        nowSec,
      ),
  ]);

  return {
    ok: true,
    status: 201,
    data: {
      intentId,
      kind: actionKind,
      target,
      summary: rule.summary(target),
      destructive: rule.destructive,
      expiresAt,
    },
  };
}

export type ConfirmIntentResult =
  | { ok: true; status: 202; data: ActionStatus }
  | { ok: false; status: 403 | 404 | 409 | 410; error: string };

export async function confirmIntent(
  db: D1Database,
  intentId: string,
  actorEmail: string,
  nowSec: number,
): Promise<ConfirmIntentResult> {
  const updated = await db
    .prepare(
      `UPDATE ops_commands
       SET status = 'queued', confirmed_at = ?
       WHERE id = ? AND status = 'intent' AND requested_by = ? AND intent_expires_at >= ?
       RETURNING *`,
    )
    .bind(nowSec, intentId, actorEmail, nowSec)
    .first<CommandRow>();

  if (updated) {
    await writeAudit(
      db,
      actorEmail,
      "intent.confirm",
      updated.target,
      { kind: updated.kind, target: updated.target, intentId, result: "queued" },
      nowSec,
    );
    return { ok: true, status: 202, data: rowToActionStatus(updated) };
  }

  const existing = await db.prepare("SELECT * FROM ops_commands WHERE id = ?").bind(intentId).first<CommandRow>();
  if (!existing) {
    await writeAudit(db, actorEmail, "intent.confirm", intentId, { intentId, result: "not_found" }, nowSec);
    return { ok: false, status: 404, error: "Action intent not found" };
  }

  if (existing.requested_by !== actorEmail) {
    await writeAudit(
      db,
      actorEmail,
      "intent.confirm",
      existing.target,
      { kind: existing.kind, target: existing.target, intentId, result: "forbidden_actor" },
      nowSec,
    );
    return { ok: false, status: 403, error: "Forbidden" };
  }

  if (existing.status === "expired" || (existing.status === "intent" && existing.intent_expires_at < nowSec)) {
    if (existing.status === "intent") {
      await db
        .prepare("UPDATE ops_commands SET status = 'expired' WHERE id = ? AND status = 'intent'")
        .bind(intentId)
        .run();
    }
    await writeAudit(
      db,
      actorEmail,
      "intent.confirm",
      existing.target,
      { kind: existing.kind, target: existing.target, intentId, result: "expired" },
      nowSec,
    );
    return { ok: false, status: 410, error: "Expired, start again" };
  }

  await writeAudit(
    db,
    actorEmail,
    "intent.confirm",
    existing.target,
    { kind: existing.kind, target: existing.target, intentId, result: "already_confirmed" },
    nowSec,
  );
  return { ok: false, status: 409, error: "Action intent already confirmed" };
}

export async function getAction(db: D1Database, id: string): Promise<ActionStatus | null> {
  const row = await db
    .prepare("SELECT * FROM ops_commands WHERE id = ? AND status != 'intent'")
    .bind(id)
    .first<CommandRow>();
  return row ? rowToActionStatus(row) : null;
}

export async function listActions(db: D1Database, limit = 20): Promise<ActionStatus[]> {
  const clamped = Math.min(50, Math.max(1, Math.round(limit)));
  const res = await db
    .prepare("SELECT * FROM ops_commands WHERE status != 'intent' ORDER BY created_at DESC LIMIT ?")
    .bind(clamped)
    .all<CommandRow>();
  return (res.results ?? []).map(rowToActionStatus);
}
