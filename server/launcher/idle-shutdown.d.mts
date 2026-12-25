import type { Effect } from "effect";

export interface IdleMonitorRecord {
  name: string;
  pid: number;
  idleTimeoutMs: number;
  pollIntervalMs: number;
  logPath: string;
  startedAt: string;
}

export function idleMonitorPidFilePath(config: { pidsDir: string }): string;

export function readIdleMonitorStateEffect(config: {
  pidsDir: string;
}): Effect.Effect<IdleMonitorRecord | null, unknown>;
