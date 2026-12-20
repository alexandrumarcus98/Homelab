import {
  CalendarClock,
  Container,
  Database,
  HardDriveDownload,
  LayoutGrid,
  type LucideIcon,
  Server,
  Settings,
  ShieldCheck,
  SquareTerminal,
  TriangleAlert,
  Users,
  Wifi,
} from "lucide-react";

export type OpsRoutePath =
  | "/"
  | "/containers"
  | "/network"
  | "/seedbox"
  | "/devices"
  | "/logs"
  | "/backups"
  | "/jobs"
  | "/incidents"
  | "/settings";

export type BoothTabId = "overview" | "queue" | "services" | "users";

export interface NavItem {
  to: OpsRoutePath;
  label: string;
  group: "Monitor" | "Maintain";
  icon: LucideIcon;
  badgeKey?: "logsWarn1h";
}

export interface BoothNavItem {
  tab: BoothTabId;
  label: string;
  icon: LucideIcon;
}

export const OPS_NAV_ITEMS: readonly NavItem[] = [
  { to: "/", label: "Overview", group: "Monitor", icon: LayoutGrid },
  { to: "/containers", label: "Containers", group: "Monitor", icon: Container },
  { to: "/network", label: "Network", group: "Monitor", icon: ShieldCheck },
  { to: "/seedbox", label: "Seedbox", group: "Monitor", icon: HardDriveDownload },
  { to: "/devices", label: "Home devices", group: "Monitor", icon: Wifi },
  { to: "/logs", label: "Live logs", group: "Monitor", icon: SquareTerminal, badgeKey: "logsWarn1h" },
  { to: "/backups", label: "DB & backups", group: "Maintain", icon: Database },
  { to: "/jobs", label: "Jobs & cron", group: "Maintain", icon: CalendarClock },
  { to: "/incidents", label: "Incidents", group: "Maintain", icon: TriangleAlert },
  { to: "/settings", label: "Settings", group: "Maintain", icon: Settings },
] as const;

export const BOOTH_NAV_ITEMS: readonly BoothNavItem[] = [
  { tab: "overview", label: "Overview", icon: LayoutGrid },
  { tab: "queue", label: "Queue", icon: HardDriveDownload },
  { tab: "services", label: "Services", icon: Server },
  { tab: "users", label: "Users", icon: Users },
] as const;

export const NAV_GROUPS: readonly ("Monitor" | "Maintain")[] = ["Monitor", "Maintain"] as const;
