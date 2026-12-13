import {
  CalendarClock,
  Container,
  Database,
  HardDriveDownload,
  LayoutGrid,
  type LucideIcon,
  Settings,
  ShieldCheck,
  SquareTerminal,
  TriangleAlert,
} from "lucide-react";

export type OpsRoutePath =
  | "/"
  | "/containers"
  | "/network"
  | "/seedbox"
  | "/logs"
  | "/backups"
  | "/jobs"
  | "/incidents"
  | "/settings";

export interface NavItem {
  to: OpsRoutePath;
  label: string;
  group: "Monitor" | "Maintain";
  icon: LucideIcon;
  badgeKey?: "logsWarn1h";
}

export const OPS_NAV_ITEMS: readonly NavItem[] = [
  { to: "/", label: "Overview", group: "Monitor", icon: LayoutGrid },
  { to: "/containers", label: "Containers", group: "Monitor", icon: Container },
  { to: "/network", label: "Network", group: "Monitor", icon: ShieldCheck },
  { to: "/seedbox", label: "Seedbox", group: "Monitor", icon: HardDriveDownload },
  { to: "/logs", label: "Live logs", group: "Monitor", icon: SquareTerminal, badgeKey: "logsWarn1h" },
  { to: "/backups", label: "DB & backups", group: "Maintain", icon: Database },
  { to: "/jobs", label: "Jobs & cron", group: "Maintain", icon: CalendarClock },
  { to: "/incidents", label: "Incidents", group: "Maintain", icon: TriangleAlert },
  { to: "/settings", label: "Settings", group: "Maintain", icon: Settings },
] as const;

export const NAV_GROUPS: readonly ("Monitor" | "Maintain")[] = ["Monitor", "Maintain"] as const;
