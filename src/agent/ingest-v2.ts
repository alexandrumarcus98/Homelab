import { jsonResponse } from "../auth";
import type { Env } from "../types";
import { type SectionName, VALID_SECTION_NAMES, validateSection } from "./sections";

export const MAX_AGENT_BODY_BYTES = 262_144;

export function emptyNoContentResponse(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "same-origin",
      "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
      "Permissions-Policy": "geolocation=(), camera=(), microphone=()",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    },
  });
}

export async function handleIngestV2(parsed: unknown, env: Env, nowSec: number): Promise<Response> {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return jsonResponse({ error: "Invalid snapshot payload" }, 400);
  }
  const body = parsed as Record<string, unknown>;
  if (body.schema_version !== 2) {
    return jsonResponse({ error: "Unsupported schema_version" }, 400);
  }

  const primaryNodeId = (env.PRIMARY_NODE_ID || "vps").trim() || "vps";
  const nodeId = typeof body.node_id === "string" ? body.node_id.trim() : "";
  if (nodeId !== primaryNodeId) {
    return jsonResponse({ error: "Forbidden" }, 403);
  }

  const collectedAt =
    typeof body.collected_at === "number" && Number.isFinite(body.collected_at) && body.collected_at > 0
      ? Math.min(nowSec, Math.round(body.collected_at))
      : nowSec;

  if (!body.sections || typeof body.sections !== "object" || Array.isArray(body.sections)) {
    return jsonResponse({ error: "Missing sections object" }, 400);
  }
  const rawSections = body.sections as Record<string, unknown>;

  const statements: D1PreparedStatement[] = [];
  for (const name of VALID_SECTION_NAMES) {
    if (!Object.hasOwn(rawSections, name) || rawSections[name] === undefined) {
      continue;
    }
    const validated = validateSection(name as SectionName, rawSections[name]);
    if (validated === null) {
      continue;
    }
    statements.push(
      env.DB.prepare(
        `INSERT INTO ops_snapshots (node_id, section, payload_json, collected_at, received_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(node_id, section) DO UPDATE SET
           payload_json = excluded.payload_json,
           collected_at = excluded.collected_at,
           received_at = excluded.received_at`,
      ).bind(nodeId, name, JSON.stringify(validated), collectedAt, nowSec),
    );
  }

  if (statements.length > 0) {
    await env.DB.batch(statements);
  }

  return emptyNoContentResponse();
}
