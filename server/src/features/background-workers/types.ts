import type { Effect } from "effect";
import type { BackendSentryCaptureOptions } from "../error-handling/types";

export type ExclusiveRunResult<Result> =
  { acquired: true; result: Result } | { acquired: false };

export interface BackgroundWorkerLockServiceInterface {
  runExclusive<Result>(params: {
    lockName: string;
    onClientError: (error: Error) => void;
    job: () => Promise<Result>;
  }): Promise<ExclusiveRunResult<Result>>;
  runExclusiveEffect?<Result>(params: {
    lockName: string;
    onClientError: (error: Error) => void;
    job: () => Effect.Effect<Result, unknown>;
  }): Effect.Effect<ExclusiveRunResult<Result>, unknown>;
}

/** Reports an error to Sentry. It never rejects, also when Sentry fails. */
export type CaptureBackgroundWorkerException = (
  error: unknown,
  options: BackendSentryCaptureOptions,
) => Promise<void>;

interface BackgroundWorkerWorkCheckOutcome {
  didWork?: boolean;
  hasPendingWork?: boolean;
}

export interface BackgroundWorkerActivityReporter {
  beginWorkCheck(
    runnerName: string,
  ): (outcome?: BackgroundWorkerWorkCheckOutcome) => void;
  noteWorkActivity(runnerName: string): void;
  setPendingWork(runnerName: string, hasPendingWork: boolean): void;
}

export interface BackgroundWorkerRunnerOptions {
  activity?: BackgroundWorkerActivityReporter;
}

export interface BackgroundWorkerRunner {
  start(): Promise<void>;
  run(payload: unknown): Promise<unknown>;
  stop?(): Promise<void>;
  initializeSource?(payload: unknown): Promise<unknown>;
}

export type BackgroundWorkerRunnerFactory = (
  options?: BackgroundWorkerRunnerOptions,
) => BackgroundWorkerRunner | Promise<BackgroundWorkerRunner>;

export type WorkerPayload = Record<string, unknown>;

export function isWorkerPayload(value: unknown): value is WorkerPayload {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function getWorkerPayload(value: unknown): WorkerPayload {
  return isWorkerPayload(value) ? value : {};
}

export function parsePositiveInteger(
  value: unknown,
  defaultValue: number,
  minimum = 1,
): number {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed >= minimum ? parsed : defaultValue;
}
