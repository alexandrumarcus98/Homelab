import { createMemoryHistory } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import { vi } from "vitest";
import { App } from "@/App";
import { createOpsStore } from "@/app/store";
import { createAppRouter } from "@/router";
import {
  FIXTURE_BACKUPS,
  FIXTURE_DB_TABLES,
  FIXTURE_DEVICE_HISTORY,
  FIXTURE_DEVICES,
  FIXTURE_HISTORY,
  FIXTURE_INCIDENTS,
  FIXTURE_JOBS,
  FIXTURE_LOGS,
  FIXTURE_NETWORK,
  FIXTURE_NODE_DETAIL,
  FIXTURE_NOW,
  FIXTURE_SEEDBOX,
  FIXTURE_SETTINGS,
  FIXTURE_SUMMARY,
  FIXTURE_UNITS,
  FIXTURE_UPDATES,
  makeActionIntent,
  makeActionStatus,
  makeLogVolume,
} from "./fixtures/ops";

export type MockRouteResult = Response | { status?: number; body: unknown };
export type MockFetchRoutes = Record<string, MockRouteResult | ((url: URL, init?: RequestInit) => MockRouteResult)>;

export function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export function createDefaultRoutes(): MockFetchRoutes {
  return {
    "/api/v2/summary": { body: FIXTURE_SUMMARY },
    "/api/v2/containers": { body: { available: true, updatedAt: FIXTURE_NOW, data: FIXTURE_UNITS } },
    "/api/v2/network": { body: { available: true, updatedAt: FIXTURE_NOW, data: FIXTURE_NETWORK } },
    "/api/v2/seedbox": { body: { available: true, updatedAt: FIXTURE_NOW, data: FIXTURE_SEEDBOX } },
    "/api/v2/backups": { body: { available: true, updatedAt: FIXTURE_NOW, data: FIXTURE_BACKUPS } },
    "/api/v2/jobs": { body: { available: true, updatedAt: FIXTURE_NOW, data: FIXTURE_JOBS } },
    "/api/v2/devices": { body: { available: true, updatedAt: FIXTURE_NOW, data: FIXTURE_DEVICES } },
    "/api/v2/updates": { body: { available: true, updatedAt: FIXTURE_NOW, data: FIXTURE_UPDATES } },
    "/api/v2/settings": { body: FIXTURE_SETTINGS },
    "/api/v2/logs": { body: { lines: FIXTURE_LOGS, cursor: 103 } },
    "/api/v2/logs/volume": (url) => {
      const range = url.searchParams.get("range");
      return { body: makeLogVolume(range === "1h" || range === "24h" ? range : "6h") };
    },
    "/api/history": { body: FIXTURE_HISTORY },
    "/api/incidents": { body: FIXTURE_INCIDENTS },
    "/api/db/tables": { body: FIXTURE_DB_TABLES },
    "/api/v2/actions/intents": (_url, init) => {
      const parsed = init?.body ? (JSON.parse(String(init.body)) as { kind?: string; target?: string }) : {};
      const kind = (parsed.kind ?? "job.run") as ReturnType<typeof makeActionIntent>["kind"];
      const target = parsed.target ?? "health-check-all";
      const destructive = kind === "container.restart" || kind === "seedbox.blacklist_research";
      return {
        status: 201,
        body: makeActionIntent({
          kind,
          target,
          summary: `${kind} ${target}`,
          destructive,
        }),
      };
    },
  };
}

export function stubApiFetch(overrides: MockFetchRoutes = {}) {
  const routes: MockFetchRoutes = { ...createDefaultRoutes(), ...overrides };
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(rawUrl, "http://localhost");
    const path = url.pathname;

    const exact = routes[path];
    if (exact) {
      const res = typeof exact === "function" ? exact(url, init) : exact;
      return res instanceof Response ? res : jsonRes(res.body, res.status ?? 200);
    }

    if (path.startsWith("/api/v2/nodes/")) {
      const id = decodeURIComponent(path.slice("/api/v2/nodes/".length));
      const matched = FIXTURE_SUMMARY.nodes.find((n) => n.id === id);
      return jsonRes({
        ...FIXTURE_NODE_DETAIL,
        ...(matched ?? {}),
        id,
      });
    }

    const historyMatch = /^\/api\/v2\/devices\/([^/]+)\/history$/.exec(path);
    if (historyMatch) {
      return jsonRes({ ...FIXTURE_DEVICE_HISTORY, id: historyMatch[1] });
    }

    if (/^\/api\/v2\/actions\/intents\/[^/]+\/confirm$/.test(path)) {
      return jsonRes(makeActionStatus({ status: "queued" }), 202);
    }

    if (/^\/api\/v2\/actions\/[^/]+$/.test(path)) {
      return jsonRes(makeActionStatus({ status: "succeeded" }), 200);
    }

    return jsonRes({ error: `Unhandled mock path: ${path}` }, 404);
  });

  vi.stubGlobal("fetch", fn);
  return fn;
}

export function renderAt(initialUrl: string, routeOverrides: MockFetchRoutes = {}) {
  Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 1440 });
  const fetchMock = stubApiFetch(routeOverrides);
  const router = createAppRouter(createMemoryHistory({ initialEntries: [initialUrl] }));
  const store = createOpsStore();
  const view = render(<App router={router} store={store} />);
  return { ...view, router, store, fetchMock };
}
