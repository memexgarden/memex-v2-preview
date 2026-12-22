import { Logic } from "@app/common/features/core/logic/logic";
import type { ErrorHandlingServiceInterface } from "@app/common/features/error-handling/services/types";
import type { UserDoc } from "@app/common/features/users/types";
import type {
  SentryErrorReportServiceInterface,
  SentryOperation,
} from "../services/types";

const MAX_QUEUED_SENTRY_OPERATIONS = 50;

interface ErrorHandlingLogicDependencies {
  service: SentryErrorReportServiceInterface;
  scheduleAfterFirstPaint: (listener: () => void) => void;
}

export class ErrorHandlingLogic
  extends Logic<ErrorHandlingLogicDependencies, Record<string, never>>
  implements ErrorHandlingServiceInterface
{
  private isReady = false;
  private queuedOperations: SentryOperation[] = [];
  private latestUser: UserDoc | null = null;

  constructor(deps: ErrorHandlingLogicDependencies) {
    super({ deps, initialState: {} });
    deps.scheduleAfterFirstPaint(() => this.start());
  }

  captureError: ErrorHandlingServiceInterface["captureError"] = (
    error,
    { context, errorClass },
  ) => {
    this.runOrQueue({ type: "error", error, context, errorClass });
  };

  captureMessage: ErrorHandlingServiceInterface["captureMessage"] = (
    message,
    options,
  ) => {
    this.runOrQueue({
      type: "message",
      message,
      context: options?.context,
    });
  };

  setUser: ErrorHandlingServiceInterface["setUser"] = (user) => {
    this.latestUser = user;
  };

  private start(): void {
    if (this.isReady || !this.deps.service.isEnabled()) {
      return;
    }
    this.isReady = true;
    const operations = this.queuedOperations;
    this.queuedOperations = [];
    for (const operation of operations) {
      this.deps.service.sendOperation(operation, this.latestUser);
    }
  }

  private runOrQueue(operation: SentryOperation): void {
    if (!this.deps.service.isEnabled()) {
      return;
    }
    if (this.isReady) {
      this.deps.service.sendOperation(operation, this.latestUser);
      return;
    }
    this.queuedOperations.push(operation);
    if (this.queuedOperations.length > MAX_QUEUED_SENTRY_OPERATIONS) {
      this.queuedOperations.shift();
    }
  }
}
