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
    this.deps.captureMessage(message);
  }

  error(message: string, fields?: LogFields): void {
    this.deps.consoleLogger.error(message, fields);
    this.deps.captureError(fields?.error ?? new Error(message), {
      context: message,
      errorClass: "red",
    });
  }
}
