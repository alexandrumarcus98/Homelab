export interface ProbeTargetConfig {
  label: string;
  url: string;
  checkHealthJson?: boolean;
}

export interface TargetCheckResult {
  label: string;
  ok: boolean;
  text: string;
}

export interface ProbeRunResult {
  summary: string;
  allOk: boolean;
  pushed: boolean;
  status?: number;
  healthcheckPinged?: boolean;
}

export const DEFAULT_TARGETS: ProbeTargetConfig[];
export function getTargets(env: Record<string, string | undefined>): ProbeTargetConfig[];
export function checkTarget(target: ProbeTargetConfig): Promise<TargetCheckResult>;
export function pingHealthcheck(
  env: Record<string, string | undefined>,
  logger?: { log?: (...args: unknown[]) => void; error?: (...args: unknown[]) => void },
  summary?: string,
): Promise<boolean>;
export function runProbeAndPush(
  env: Record<string, string | undefined>,
  logger?: { log?: (...args: unknown[]) => void; error?: (...args: unknown[]) => void },
  options?: { retryDelaysMs?: number[] },
): Promise<ProbeRunResult>;

