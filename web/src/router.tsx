import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  type RouterHistory,
  redirect,
} from "@tanstack/react-router";
import { type ComponentType, lazy, Suspense } from "react";
import { z } from "zod";
import { AppShell } from "@/shell/AppShell";
import { PlaceholderView } from "@/views/PlaceholderView";

const OverviewView = lazy(() => import("@/views/overview/OverviewView"));
const ContainersView = lazy(() => import("@/views/containers/ContainersView"));
const NetworkView = lazy(() => import("@/views/network/NetworkView"));
const SeedboxView = lazy(() => import("@/views/seedbox/SeedboxView"));
const LogsView = lazy(() => import("@/views/logs/LogsView"));
const BackupsView = lazy(() => import("@/views/backups/BackupsView"));
const JobsView = lazy(() => import("@/views/jobs/JobsView"));
const DevicesView = lazy(() => import("@/views/devices/DevicesView"));
const IncidentsView = lazy(() => import("@/views/incidents/IncidentsView"));
const SettingsView = lazy(() => import("@/views/settings/SettingsView"));
const BoothView = lazy(() => import("@/views/booth/BoothView"));

function withSuspense(Component: ComponentType) {
  return function LazyRouteView() {
    return (
      <Suspense
        fallback={
          <div role="status" aria-busy="true" className="space-y-4 animate-pulse">
            <div className="h-8 w-64 rounded-base bg-surface-high" />
            <div className="h-32 w-full rounded-lg bg-surface-container" />
          </div>
        }
      >
        <Component />
      </Suspense>
    );
  };
}

const searchSchema = z.object({
  scope: z.string().optional(),
  sel: z.string().optional(),
  tab: z.string().optional(),
  /** Live Logs time window, unix seconds: [since, until). */
  since: z.number().int().nonnegative().optional(),
  until: z.number().int().nonnegative().optional(),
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
  component: withSuspense(OverviewView),
});

const containersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/containers",
  component: withSuspense(ContainersView),
});

const networkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/network",
  component: withSuspense(NetworkView),
});

const seedboxRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/seedbox",
  component: withSuspense(SeedboxView),
});

const logsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/logs",
  component: withSuspense(LogsView),
});

const backupsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/backups",
  component: withSuspense(BackupsView),
});

const devicesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/devices",
  component: withSuspense(DevicesView),
});

const jobsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/jobs",
  component: withSuspense(JobsView),
});

const incidentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/incidents",
  component: withSuspense(IncidentsView),
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: withSuspense(SettingsView),
});

const boothRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/booth",
  component: withSuspense(BoothView),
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
  devicesRoute,
  incidentsRoute,
  settingsRoute,
  boothRoute,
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
