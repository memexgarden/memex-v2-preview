import type {
  BackendSentryCaptureOptions,
  BackendSentryServiceInterface,
} from "../types";

/** Keeps the reports in memory. */
export class TestBackendSentryService implements BackendSentryServiceInterface {
  readonly reports: { error: unknown; options: BackendSentryCaptureOptions }[] =
    [];

  captureException(error: unknown, options: BackendSentryCaptureOptions): void {
    this.reports.push({ error, options });
  }

  async captureExceptionAndFlush(
    error: unknown,
    options: BackendSentryCaptureOptions,
  ): Promise<boolean> {
    this.captureException(error, options);
    return true;
  }
}
