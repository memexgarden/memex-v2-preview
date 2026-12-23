import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { BrowserClient } from "@sentry/browser";
import { Effect } from "effect";
import {
  reportableFailure,
  runDetachedReport,
  sendDetachedReport,
} from "@app/common/features/error-handling/utils/failure-report";
import type { ErrorHandlingServiceInterface } from "./types";

type CaptureClient = Pick<BrowserClient, "captureException" | "captureMessage">;

export class BackgroundSentryErrorHandlingService implements ErrorHandlingServiceInterface {
  private client?: CaptureClient;
  private loading = false;
  private pending: Array<(client: CaptureClient) => void> = [];
  private readonly enabled =
    import.meta.env?.MODE === "production" &&
    Boolean(import.meta.env?.VITE_SENTRY_DSN);

  constructor(private readonly deps: { logger: LoggerServiceInterface }) {}

  private capture(send: (client: CaptureClient) => void): void {
    if (!this.enabled) return;
    const capture = (client: CaptureClient) =>
      sendDetachedReport(
        () => send(client),
        (error) =>
          this.deps.logger.error("Background Sentry capture failed", { error }),
      );
    if (this.client) {
      capture(this.client);
      return;
    }

    if (this.pending.length === 50) this.pending.shift();
    this.pending.push(capture);
    if (this.loading) return;
    this.loading = true;
    runDetachedReport(
      Effect.gen({ self: this }, function* () {
        const { createBackgroundSentryClient } = yield* Effect.tryPromise({
          try: () => import("../utils/sentry-client"),
          catch: (error) => error,
        });
        this.client = createBackgroundSentryClient();
        for (const report of this.pending.splice(0)) report(this.client);
      }),
      (error) => {
        this.loading = false;
        this.deps.logger.error("Failed to initialize background Sentry", {
          error,
        });
      },
    );
  }

  captureError: ErrorHandlingServiceInterface["captureError"] = (
    error,
    { context, errorClass },
  ) => {
    const failure = reportableFailure(error, context);
    if (!failure) return;
    const captureContext = {
      tags: {
        context,
        "error-class": errorClass,
        "failure-kind": failure.kind,
      },
    };
    this.capture((client) =>
      client.captureException(failure.error, {
        originalException: failure.error,
        captureContext,
      }),
    );
  };

  captureMessage: ErrorHandlingServiceInterface["captureMessage"] = (
    message,
    options,
  ) => {
    const captureContext = {
      tags: options?.context ? { context: options.context } : undefined,
    };
    this.capture((client) =>
      client.captureMessage(message, undefined, { captureContext }),
    );
  };

  setUser: ErrorHandlingServiceInterface["setUser"] = () => {};
}
