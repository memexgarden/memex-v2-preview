import { Effect } from "effect";
import type {
  BackendSentryCaptureOptions,
  BackendSentryServiceInterface,
} from "../types";

export class TestBackendSentryService implements BackendSentryServiceInterface {
  readonly reports: { error: unknown; options: BackendSentryCaptureOptions }[] =
    [];

  captureException(error: unknown, options: BackendSentryCaptureOptions): void {
    this.reports.push({ error, options });
  }

  captureExceptionAndFlush(
    error: unknown,
    options: BackendSentryCaptureOptions,
  ): Effect.Effect<boolean> {
    return Effect.sync(() => {
      this.captureException(error, options);
      return true;
    });
  }
}
