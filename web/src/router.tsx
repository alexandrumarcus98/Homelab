import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  type RouterHistory,
  redirect,
} from "@tanstack/react-router";
import { z } from "zod";
import { AppShell } from "@/shell/AppShell";
import { PlaceholderView } from "@/views/PlaceholderView";

const searchSchema = z.object({
  scope: z.string().optional(),
  sel: z.string().optional(),
});

export type AppSearch = z.infer<typeof searchSchema>;

function validateAppSearch(search: Record<string, unknown>): AppSearch {
  const parsed = searchSchema.safeParse(search);
  return parsed.success ? parsed.data : {};
}

const rootRoute = createRootRoute({
  validateSearch: validateAppSearch,
  component: () => (
    <AppShell>
      <Outlet />
    </AppShell>
  ),
});

const overviewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: () => (
    <PlaceholderView
      title="Infrastructure Overview"
      description="Live node health, traffic, latencies, and maintenance timeline."
    />
  ),
});

const containersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/containers",
  component: () => (
    <PlaceholderView
      title="Containers & Services"
      description="Docker containers and systemd units across managed hosts."
    />
  ),
});

const networkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/network",
  component: () => (
    <PlaceholderView
      title="Network & WireGuard"
      description="WireGuard mesh peers, firewall rules, Fail2ban jails, and TLS certificates."
    />
  ),
});

const seedboxRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/seedbox",
  component: () => (
    <PlaceholderView
      title="Seedbox & Downloads"
      description="qBittorrent transfer queue, *arr service health, and cleanup actions."
    />
  ),
});

const logsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/logs",
  component: () => (
    <PlaceholderView title="Live Logs" description="Redacted real-time journald and container log stream." />
  ),
});

const backupsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/backups",
  component: () => (
    <PlaceholderView title="DB & Backups" description="Restic snapshots, SQLite integrity checks, and D1 tables." />
  ),
});

const jobsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/jobs",
  component: () => (
    <PlaceholderView title="Jobs & Cron" description="Scheduled cron tasks, systemd timers, and Healthchecks.io." />
  ),
});

const incidentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/incidents",
  component: () => (
    <PlaceholderView title="Incidents & Updates" description="Open and resolved incidents plus pending updates." />
  ),
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: () => (
    <PlaceholderView
      title="Settings & Security"
      description="Read-only host access, Muuvies accounts, alerting status, and appearance."
    />
  ),
});

const muuviesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/muuvies",
  component: () => (
    <PlaceholderView
      title="Muuvies Workspace"
      description="Media transfer status, *arr service health, and maintenance summary."
    />
  ),
});

const legacyInfraRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/infra",
  beforeLoad: () => {
    throw redirect({ to: "/containers" });
  },
});

const legacyDbRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/db",
  beforeLoad: () => {
    throw redirect({ to: "/backups" });
  },
});

export const routeTree = rootRoute.addChildren([
  overviewRoute,
  containersRoute,
  networkRoute,
  seedboxRoute,
  logsRoute,
  backupsRoute,
  jobsRoute,
  incidentsRoute,
  settingsRoute,
  muuviesRoute,
  legacyInfraRoute,
  legacyDbRoute,
]);

export function createAppRouter(history?: RouterHistory) {
  return createRouter({
    routeTree,
    history,
    defaultNotFoundComponent: () => (
      <PlaceholderView title="Not found" description="The requested operations view does not exist." />
    ),
  });
}

export const router = createAppRouter();

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
