import type { Effect } from "effect";

/** Only diagnostic fields and the operational fields allowed for this context leave the process. */
export type BackendSentryCaptureOptions = {
  context: string;
  extras?: Record<string, string | number | boolean | null | undefined>;
  fingerprint?: string[];
  tags?: Record<string, string>;
};

export interface BackendSentryServiceInterface {
  captureException(error: unknown, options: BackendSentryCaptureOptions): void;
  captureExceptionAndFlush(
    error: unknown,
    options: BackendSentryCaptureOptions,
  ): Effect.Effect<boolean, unknown>;
}
