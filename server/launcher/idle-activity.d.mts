import type { Effect } from "effect";

export const DEFAULT_LOCAL_IDLE_SHUTDOWN_MINUTES: number;

export function resolveLocalIdleShutdownMinutes(config?: {
  mode?: string;
  env?: Record<string, string | undefined>;
}): number;

export function resolveLocalIdleShutdownMs(config?: {
  mode?: string;
  env?: Record<string, string | undefined>;
}): number;

export function idleActivityFilePath(config: { stateDir: string }): string;

export function isCoreProbeRequest(request?: {
  method?: string;
  url?: string;
}): boolean;

export function isGatewayActivityLogLine(line: string): boolean;

export function recordStackActivityEffect(
  activityFile: string | null | undefined,
  options?: { nowMs?: number; source?: string },
): Effect.Effect<void, unknown>;

export function readStackActivityMsEffect(
  activityFile: string | null | undefined,
): Effect.Effect<number, unknown>;

export function createLocalActivityTracker(options: {
  run: (effect: Effect.Effect<void>) => unknown;
  activityFile?: string | null;
  servers?: readonly unknown[];
  hasBackgroundTasks?: () => boolean;
  throttleMs?: number;
  heartbeatIntervalMs?: number;
}): {
  touch: (source: string, options?: { force?: boolean }) => void;
  stop: () => void;
} | null;

export function scanGatewayLogForActivityEffect(
  logPath: string | null | undefined,
  offset?: number,
): Effect.Effect<{ nextOffset: number; sawActivity: boolean }, unknown>;
