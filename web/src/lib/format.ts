import type { ProbeSummary } from "@/app/v1-types";

export type Tone = "ok" | "warn" | "fail" | "muted";

export const HOUR = 3600;

export function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

export function esc(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function isSafeHttpUrl(raw: unknown): boolean {
  try {
    const u = new URL(String(raw ?? ""));
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export function fmtTime(epochSec: number | null | undefined): string {
  if (!epochSec) return "—";
  return new Date(epochSec * 1000).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function fmtUtcClock(epochSec: number | null | undefined): string {
  if (!epochSec) return "—";
  const d = new Date(epochSec * 1000);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  const ss = String(d.getUTCSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss} UTC`;
}

export function fmtAgeMin(min: number): string {
  if (!Number.isFinite(min) || min < 1) return "just now";
  if (min < 60) return `${Math.round(min)}m ago`;
  const h = min / 60;
  if (h < 48) return `${h < 10 ? h.toFixed(1).replace(/\.0$/, "") : Math.round(h)}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

export function fmtRelIso(isoStr: string | null | undefined): string {
  if (!isoStr) return "never";
  const parsed = Date.parse(isoStr);
  if (!Number.isFinite(parsed)) return "unknown";
  return fmtAgeMin(Math.max(0, (Date.now() - parsed) / 60000));
}

export function fmtFutureIso(isoStr: string | null | undefined): string {
  if (!isoStr) return "—";
  const parsed = Date.parse(isoStr);
  if (!Number.isFinite(parsed)) return "unknown";
  const deltaMin = (parsed - Date.now()) / 60000;
  const fmtSpan = (min: number): string => {
    if (min < 1) return "<1m";
    if (min < 60) return `${Math.round(min)}m`;
    const h = min / 60;
    if (h < 48) return `${h < 10 ? h.toFixed(1).replace(/\.0$/, "") : Math.round(h)}h`;
    return `${Math.round(h / 24)}d`;
  };
  return deltaMin >= 0 ? `in ${fmtSpan(deltaMin)}` : `overdue ${fmtSpan(-deltaMin)}`;
}

export function fmtDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "—";
  if (sec < 90) return `${Math.max(1, Math.round(sec / 60))}m`;
  if (sec < 2 * HOUR) return `${Math.round(sec / 60)}m`;
  return `${Math.round(sec / HOUR)}h`;
}

export function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const exp = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** exp).toFixed(exp === 0 ? 0 : 1)} ${units[exp]}`;
}

export function probeName(p: Partial<ProbeSummary> | null | undefined): string {
  return String(p?.label ?? "").split("/")[0] || "Endpoint";
}

export function probeSubUrl(p: Partial<ProbeSummary> | null | undefined): string {
  const raw = String(p?.url ?? "");
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    if (parsed.pathname && parsed.pathname !== "/") {
      return parsed.pathname;
    }
  } catch {
    // Fall back to raw URL string when not parseable.
  }
  return raw.replace(/\/$/, "");
}

export function tone(status: unknown): Tone {
  const s = String(status ?? "").toLowerCase();
  if (["ok", "up", "healthy", "resolved", "new"].includes(s)) return "ok";
  if (["warn", "grace", "late"].includes(s)) return "warn";
  if (["fail", "down", "open", "critical", "error"].includes(s)) return "fail";
  return "muted";
}

export function maskEmail(email: string): string {
  const trimmed = email.trim();
  const at = trimmed.indexOf("@");
  if (at <= 0) return trimmed;
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  const dot = domain.lastIndexOf(".");
  if (dot <= 0) return `${local[0]}***@${domain[0] ?? "*"}***`;
  return `${local[0]}***@${domain[0]}***${domain.slice(dot)}`;
}
