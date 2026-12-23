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
  private user: Pick<UserDoc, "id" | "email"> | null = null;

  constructor(
    private readonly deps: { report: (report: ErrorHandlingReport) => void },
  ) {}

  captureError: ErrorHandlingServiceInterface["captureError"] = (
    error,
    { context, errorClass },
  ) =>
    this.deps.report({
      type: "error",
      error,
      context,
      errorClass,
      user: this.user,
    });

  captureMessage: ErrorHandlingServiceInterface["captureMessage"] = (
    message,
    options,
  ) =>
    this.deps.report({
      type: "message",
      message,
      context: options?.context,
      user: this.user,
    });

  setUser: ErrorHandlingServiceInterface["setUser"] = (user) => {
    this.user = user ? { id: user.id, email: user.email } : null;
  };
}
