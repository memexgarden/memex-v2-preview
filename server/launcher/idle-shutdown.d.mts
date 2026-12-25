export const IDLE_MONITOR_SERVICE_NAME: string;

export interface IdleMonitorConfig {
  mode?: string;
  repoRoot: string;
  cacheDir?: string;
  pidsDir: string;
  logsDir: string;
  stateDir: string;
  pgSocketDir?: string;
  pgUser?: string;
  pgDatabase?: string;
  ports?: { postgres?: number };
  env?: Record<string, string | undefined>;
}

export interface IdleMonitorRecord {
  name: string;
  pid: number;
  idleTimeoutMs: number;
  pollIntervalMs: number;
  logPath: string;
  startedAt: string;
}

export function idleMonitorPidFilePath(config: { pidsDir: string }): string;
export function idleMonitorSpecPath(config: { pidsDir: string }): string;
export function idleMonitorLogPath(config: { logsDir: string }): string;

export function hasAnyLiveManagedProcess(pidsDir: string): Promise<boolean>;

export function stopStackFromPidDir(options?: {
  pidsDir: string;
  activityFile?: string | null;
  log?: (message: string) => void;
}): Promise<void>;

export function readIdleMonitorState(config: {
  pidsDir: string;
}): Promise<IdleMonitorRecord | null>;

export function stopLocalIdleMonitor(
  config: { pidsDir: string; stateDir: string },
  options?: { log?: (message: string) => void },
): Promise<void>;

export function ensureLocalIdleMonitor(
  config: IdleMonitorConfig,
  options?: {
    log?: (message: string) => void;
    psqlBin?: string | null;
    pollIntervalMs?: number | null;
  },
): Promise<IdleMonitorRecord | null>;

export function syncLocalIdleMonitor(
  config: IdleMonitorConfig,
  options?: { log?: (message: string) => void },
): Promise<IdleMonitorRecord | null>;
