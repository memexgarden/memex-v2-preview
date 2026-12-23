import {
  reportableFailure,
  sendDetachedReport,
} from "@app/common/features/error-handling/utils/failure-report";
import {
  diagnosticKey,
  diagnosticText,
} from "@app/common/features/core/errors/diagnostics";
import type {
  LogFields,
  LoggerServiceInterface,
} from "@app/common/features/core/services/types";

/** Connects template diagnostics to Memex's existing Sentry/error-handling boundary. */
export class DiagnosticLoggerService implements LoggerServiceInterface {
  constructor(
    private readonly deps: {
      consoleLogger: LoggerServiceInterface;
      captureError: (
        error: unknown,
        options: { context: string; errorClass: "red" },
      ) => void;
      captureMessage: (message: string) => void;
    },
  ) {}

  debug(message: string, fields?: LogFields): void {
    this.deps.consoleLogger.debug(message, fields);
  }

  info(message: string, fields?: LogFields): void {
    this.deps.consoleLogger.info(message, fields);
  }

  warn(message: string, fields?: LogFields): void {
    this.deps.consoleLogger.warn(message, fields);
    sendDetachedReport(
      () => this.deps.captureMessage(diagnosticText(message)),
      this.reportFailure,
    );
  }

  error(message: string, fields?: LogFields): void {
    const failure = reportableFailure(fields?.error, message);
    if (!failure) return;
    this.deps.consoleLogger.error(message, fields);
    sendDetachedReport(
      () =>
        this.deps.captureError(failure.error ?? new Error(message), {
          context: diagnosticKey(message),
          errorClass: "red",
        }),
      this.reportFailure,
    );
  }

  private reportFailure = (error: unknown): void => {
    this.deps.consoleLogger.warn("Diagnostic delivery failed", { error });
  };
}
