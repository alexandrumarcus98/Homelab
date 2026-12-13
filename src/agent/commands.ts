import { jsonResponse } from "../auth";
import type { ActionKind, AgentCommand } from "../contract/v2";
import { emptyNoContentResponse } from "./ingest-v2";

const QUEUED_EXPIRE_SEC = 10 * 60;
const MAX_OUTPUT_CHARS = 8192;
const POLL_STEP_MS = 2000;
const MAX_WAIT_SEC = 25;

interface ClaimedRow {
  id: string;
  kind: string;
  target: string;
  params_json: string;
}

function parseParams(raw: string): Record<string, string> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export async function claimCommands(db: D1Database, nowSec: number, max = 5): Promise<AgentCommand[]> {
  const limit = Math.min(20, Math.max(1, Math.round(max)));

  await db
    .prepare(
      "UPDATE ops_commands SET status = 'expired' WHERE status = 'queued' AND COALESCE(confirmed_at, created_at) < ?",
    )
    .bind(nowSec - QUEUED_EXPIRE_SEC)
    .run();

  const res = await db
    .prepare(
      `UPDATE ops_commands
       SET status = 'claimed', claimed_at = ?
       WHERE id IN (
         SELECT id FROM ops_commands WHERE status = 'queued' ORDER BY created_at ASC LIMIT ?
       )
         AND status = 'queued'
       RETURNING id, kind, target, params_json`,
    )
    .bind(nowSec, limit)
    .all<ClaimedRow>();

  return (res.results ?? []).map((row) => ({
    id: row.id,
    kind: row.kind as ActionKind,
    target: row.target,
    params: parseParams(row.params_json),
  }));
}

export async function pollAgentCommands(
  db: D1Database,
  waitSec: number,
  nowSecFn: () => number,
  sleepFn: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<AgentCommand[]> {
  const clampedWaitSec = Math.min(MAX_WAIT_SEC, Math.max(0, Number.isFinite(waitSec) ? waitSec : 0));
  const deadlineMs = Date.now() + clampedWaitSec * 1000;

  for (;;) {
    const claimed = await claimCommands(db, nowSecFn());
    if (claimed.length > 0 || clampedWaitSec === 0) {
      return claimed;
    }
    const remainingMs = deadlineMs - Date.now();
    if (remainingMs <= 0) {
      return [];
    }
    await sleepFn(Math.min(POLL_STEP_MS, remainingMs));
  }
}

export async function completeCommand(db: D1Database, id: string, rawBody: unknown, nowSec: number): Promise<Response> {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return jsonResponse({ error: "Invalid result payload" }, 400);
  }
  const body = rawBody as Record<string, unknown>;
  if (typeof body.ok !== "boolean") {
    return jsonResponse({ error: "Missing boolean ok field" }, 400);
  }

  const exitCode =
    typeof body.exit_code === "number" && Number.isFinite(body.exit_code) ? Math.round(body.exit_code) : null;
  const output = typeof body.output === "string" ? body.output.slice(0, MAX_OUTPUT_CHARS) : "";
  const nextStatus = body.ok ? "succeeded" : "failed";

  const updated = await db
    .prepare(
      `UPDATE ops_commands
       SET status = ?, finished_at = ?, exit_code = ?, output = ?
       WHERE id = ? AND status = 'claimed'
       RETURNING kind, target`,
    )
    .bind(nextStatus, nowSec, exitCode, output, id)
    .first<{ kind: string; target: string }>();

  if (!updated) {
    const exists = await db
      .prepare("SELECT status FROM ops_commands WHERE id = ?")
      .bind(id)
      .first<{ status: string }>();
    if (!exists) {
      return jsonResponse({ error: "Command not found" }, 404);
    }
    return jsonResponse({ error: "Command is not in claimed state" }, 409);
  }

  await db
    .prepare("INSERT INTO audit_log (actor, action, target, detail_json, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(
      "agent",
      "command.complete",
      updated.target,
      JSON.stringify({ id, kind: updated.kind, ok: body.ok, exitCode }),
      nowSec,
    )
    .run();

  return emptyNoContentResponse();
}
