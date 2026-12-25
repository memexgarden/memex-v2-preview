export const DEFAULT_LOCAL_IDLE_SHUTDOWN_MINUTES: number;
export const LAUNCHER_ONLY_ENV_KEYS: readonly string[];
export const CORE_PROBE_PATHS: ReadonlySet<string>;

export function isLauncherOnlyEnvKey(key: string): boolean;

export function resolveLocalIdleShutdownMinutes(config?: {
  mode?: string;
  env?: Record<string, string | undefined>;
}): number;

export function resolveLocalIdleShutdownMs(config?: {
  mode?: string;
  env?: Record<string, string | undefined>;
}): number;

export function resolveIdleMonitorPollIntervalMs(idleTimeoutMs: number): number;

export function idleActivityFilePath(config: { stateDir: string }): string;

export function resolveLocalIdleActivityFile(config?: {
  mode?: string;
  stateDir: string;
  env?: Record<string, string | undefined>;
}): string | null;

export function withLocalIdleActivityEnv(
  service: { name?: string; env?: Record<string, string | undefined> },
  config?: {
    mode?: string;
    stateDir: string;
    env?: Record<string, string | undefined>;
  },
): Record<string, string | undefined>;

export function isCoreProbeRequest(request?: {
  method?: string;
  url?: string;
}): boolean;

export function isGatewayActivityLogLine(line: string): boolean;

export function recordStackActivity(
  activityFile: string | null | undefined,
  options?: { nowMs?: number; source?: string },
): Promise<void>;

export function readStackActivityMs(
  activityFile: string | null | undefined,
): Promise<number>;

export function createThrottledActivityToucher(
  getActivityFile: () => string | null | undefined,
  options?: { throttleMs?: number; ignoreServices?: readonly string[] },
): (serviceName: string) => void;

export function createLocalActivityTracker(options?: {
  activityFile?: string | null;
  servers?: readonly unknown[];
  hasBackgroundTasks?: () => boolean;
  throttleMs?: number;
  heartbeatIntervalMs?: number;
}): {
  touch: (source: string, options?: { force?: boolean }) => void;
  stop: () => void;
} | null;

export function scanGatewayLogForActivity(
  logPath: string | null | undefined,
  offset?: number,
): Promise<{ nextOffset: number; sawActivity: boolean }>;

export function queryExternalPostgresActivityMs(options?: {
  psqlBin?: string;
  pgSocketDir?: string;
  pgPort?: number;
  pgUser?: string;
  pgDatabase?: string;
  idleTimeoutMs?: number;
}): Promise<number>;
