import type { HomeDeviceView } from "@contract";
import { ChevronRight } from "lucide-react";
import { ago, displayName, KIND_ICON, shortId } from "./deviceFormat";
import { PresenceBars } from "./PresenceBars";

export interface DeviceRowProps {
  device: HomeDeviceView;
  nowSec: number;
  onOpen: (id: string) => void;
}

export function DeviceRow({ device, nowSec, onOpen }: DeviceRowProps) {
  const Icon = KIND_ICON[device.kind];
  const name = displayName(device);
  const pulse = device.online && device.isNew;

  return (
    <li className="border-b border-outline-variant last:border-b-0">
      <button
        type="button"
        onClick={() => onOpen(device.id)}
        aria-label={`${name}${device.named ? "" : ` ${shortId(device.id)}`}, ${device.online ? "online" : "offline"}. Show details`}
        className={[
          "group flex min-h-14 w-full items-center gap-gutter-md px-gutter-lg py-gutter-md text-left cursor-pointer",
          "transition-colors duration-(--dur-state-change) hover:bg-surface-high",
          "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary",
          device.online ? "" : "text-on-surface-variant",
        ].join(" ")}
      >
        <span className="relative flex size-9 shrink-0 items-center justify-center rounded-md bg-surface-high">
          <Icon aria-hidden="true" className="size-4" />
          <span
            aria-hidden="true"
            className={[
              "absolute -top-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-surface-container",
              device.online ? "bg-success" : device.usuallyOnline ? "bg-warning" : "bg-outline",
              pulse ? "motion-safe:animate-soft-pulse" : "",
            ].join(" ")}
          />
        </span>

        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className={["truncate text-label-lg", device.online ? "text-on-surface" : ""].join(" ")}>{name}</span>
            {device.named ? null : (
              <span className="num text-mono-sm text-on-surface-variant">{shortId(device.id)}</span>
            )}
            {device.isNew ? (
              <span className="rounded-sm bg-warning-container px-1.5 text-label-sm text-on-warning-container">
                New
              </span>
            ) : null}
          </span>
          <span className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-body-sm text-on-surface-variant">
            {device.vendor ? <span className="truncate">{device.vendor}</span> : null}
            <span className="num">
              {device.online ? ago(device.lastSeenAt, nowSec) : `seen ${ago(device.lastSeenAt, nowSec)}`}
            </span>
            {device.usuallyOnline ? <span className="text-warning">Usually online</span> : null}
          </span>
        </span>

        <PresenceBars hours={device.presence24h} className="shrink-0" />
        <ChevronRight
          aria-hidden="true"
          className="hidden size-4 shrink-0 text-on-surface-variant opacity-0 transition-opacity duration-(--dur-state-change) group-hover:opacity-100 sm:block"
        />
      </button>
    </li>
  );
}
