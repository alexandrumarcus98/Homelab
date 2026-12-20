import type { HomeDeviceKind, HomeDeviceView } from "@contract";
import { Cpu, Laptop, type LucideIcon, Plug, Router, Smartphone, Tv, WashingMachine } from "lucide-react";
import { fmtAgeMin } from "@/lib/format";

export const KIND_ICON: Record<HomeDeviceKind, LucideIcon> = {
  phone: Smartphone,
  tv: Tv,
  computer: Laptop,
  appliance: WashingMachine,
  network: Router,
  iot: Plug,
  unknown: Cpu,
};

export const KIND_LABEL: Record<HomeDeviceKind, string> = {
  phone: "Phone",
  tv: "TV",
  computer: "Computer",
  appliance: "Appliance",
  network: "Network",
  iot: "Smart device",
  unknown: "Unknown",
};

/** Short, stable label for a device id. The id is already a keyed hash, never a MAC address. */
export function shortId(id: string): string {
  return `dev-${id.slice(0, 4)}`;
}

export function displayName(device: HomeDeviceView): string {
  return device.named ? device.name : "Unknown device";
}

export function ago(epochSec: number | null | undefined, nowSec: number): string {
  if (!epochSec) {
    return "never";
  }
  return fmtAgeMin(Math.max(0, (nowSec - epochSec) / 60));
}

export type DeviceFilter = "all" | "online" | "offline" | "new";

export function matchesQuery(device: HomeDeviceView, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) {
    return true;
  }
  return [displayName(device), device.vendor ?? "", shortId(device.id), KIND_LABEL[device.kind]].some((field) =>
    field.toLowerCase().includes(q),
  );
}

export function matchesFilter(device: HomeDeviceView, filter: DeviceFilter): boolean {
  if (filter === "online") return device.online;
  if (filter === "offline") return !device.online;
  if (filter === "new") return device.isNew;
  return true;
}

/** Online: new devices first, then by name. Offline: usually-online first, then most recently seen. */
export function sortDevices(devices: HomeDeviceView[]): HomeDeviceView[] {
  return [...devices].sort((a, b) => {
    if (a.online !== b.online) return a.online ? -1 : 1;
    if (a.online) {
      if (a.isNew !== b.isNew) return a.isNew ? -1 : 1;
      return displayName(a).localeCompare(displayName(b));
    }
    if (a.usuallyOnline !== b.usuallyOnline) return a.usuallyOnline ? -1 : 1;
    return (b.lastSeenAt ?? 0) - (a.lastSeenAt ?? 0);
  });
}
