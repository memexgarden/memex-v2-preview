import {
  hostError,
  reportableFailure,
  sendDetachedReport,
} from "@app/common/features/error-handling/utils/failure-report";
import {
  diagnosticKey,
  diagnosticText,
} from "@app/common/features/core/errors/diagnostics";
import type { UserDoc } from "@app/common/features/users/types";
import type { ErrorClass, ErrorHandlingServiceInterface } from "./types";

export type ErrorHandlingReport =
  | {
      type: "error";
      error: unknown;
      context?: string;
      errorClass: ErrorClass;
      user: Pick<UserDoc, "id" | "email"> | null;
    }
  | {
      type: "message";
      message: string;
      context?: string;
      user: Pick<UserDoc, "id" | "email"> | null;
    };

/**
 * Error handling that hands each report to a callback instead of a Sentry SDK,
 * for runtimes whose host already reports errors (for example the sidebar
 * runtime in the mobile WebView, which forwards to the app's native Sentry).
 */
export class CallbackErrorHandlingService implements ErrorHandlingServiceInterface {
  constructor(
    private readonly deps: { report: (report: ErrorHandlingReport) => void },
  ) {}

  private report(report: ErrorHandlingReport): void {
    sendDetachedReport(
      () => this.deps.report(report),
      () => console.warn("Error report delivery failed"),
    );
  }

  captureError: ErrorHandlingServiceInterface["captureError"] = (
    error,
    { context, errorClass },
  ) => {
    const failure = reportableFailure(error, context);
    if (!failure) return;
    this.report({
      type: "error",
      error: hostError(failure),
      context: context && diagnosticKey(context),
      errorClass,
      user: null,
    });
  };

  captureMessage: ErrorHandlingServiceInterface["captureMessage"] = (
    message,
    options,
  ) =>
    this.report({
      type: "message",
      message: diagnosticText(message),
      context: options?.context && diagnosticKey(options.context),
      user: null,
    });

  setUser: ErrorHandlingServiceInterface["setUser"] = () => {};
}
