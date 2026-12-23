import type { ErrorHandlingServiceInterface } from "@app/common/features/error-handling/services/types";

/** Keeps the captured errors, so that a test can read them. */
export class TestErrorHandlingService implements ErrorHandlingServiceInterface {
  readonly errors: unknown[] = [];

  captureError: ErrorHandlingServiceInterface["captureError"] = (error) => {
    this.errors.push(error);
  };

  captureMessage(): void {}

  setUser(): void {}
}
