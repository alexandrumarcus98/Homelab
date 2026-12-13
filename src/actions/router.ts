import { jsonResponse } from "../auth";
import type { Env } from "../types";
import { confirmIntent, createIntent, getAction, listActions } from "./intents";

const CONFIRM_RE = /^\/api\/v2\/actions\/intents\/([a-zA-Z0-9-]+)\/confirm$/;
const ACTION_ID_RE = /^\/api\/v2\/actions\/([a-zA-Z0-9-]+)$/;

export async function handleActionsRoute(
  request: Request,
  url: URL,
  env: Env,
  actorEmail: string,
  nowSec: number,
  isSameOriginPost: (req: Request, u: URL) => boolean,
  parseJsonBody: (
    req: Request,
    maxBytes: number,
  ) => Promise<{ ok: true; data: unknown } | { ok: false; status: number; error: string }>,
): Promise<Response | null> {
  if (url.pathname === "/api/v2/actions/intents") {
    if (request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }
    if (!isSameOriginPost(request, url)) {
      console.warn("auth_denied code=CSRF_ORIGIN_MISMATCH");
      return jsonResponse({ error: "Forbidden" }, 403);
    }
    const parsed = await parseJsonBody(request, 16_384);
    if (!parsed.ok) {
      return jsonResponse({ error: parsed.error }, parsed.status);
    }
    const res = await createIntent(env.DB, parsed.data, actorEmail, nowSec);
    if (!res.ok) {
      return jsonResponse({ error: res.error }, res.status);
    }
    return jsonResponse(res.data, res.status);
  }

  const confirmMatch = CONFIRM_RE.exec(url.pathname);
  if (confirmMatch) {
    if (request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }
    if (!isSameOriginPost(request, url)) {
      console.warn("auth_denied code=CSRF_ORIGIN_MISMATCH");
      return jsonResponse({ error: "Forbidden" }, 403);
    }
    const res = await confirmIntent(env.DB, confirmMatch[1], actorEmail, nowSec);
    if (!res.ok) {
      return jsonResponse({ error: res.error }, res.status);
    }
    return jsonResponse(res.data, res.status);
  }

  if (url.pathname === "/api/v2/actions" && request.method === "GET") {
    const rawLimit = Number(url.searchParams.get("limit") || "20");
    const items = await listActions(env.DB, Number.isFinite(rawLimit) ? rawLimit : 20);
    return jsonResponse(items);
  }

  const actionMatch = ACTION_ID_RE.exec(url.pathname);
  if (actionMatch && request.method === "GET") {
    const item = await getAction(env.DB, actionMatch[1]);
    if (!item) {
      return jsonResponse({ error: "Not found" }, 404);
    }
    return jsonResponse(item);
  }

  return null;
}
