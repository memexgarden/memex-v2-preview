import type { BrowserClient } from "@sentry/browser";
import { Effect } from "effect";
import {
  privateSentryEvent,
  reportableFailure,
  runDetachedReport,
} from "@app/common/features/error-handling/utils/failure-report";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../../core/utils/boundary-effect";
import { getEnv } from "../../core/utils/env";
import type {
  BackendSentryCaptureOptions,
  BackendSentryServiceInterface,
} from "../types";

type BackendSentryClient = Pick<BrowserClient, "captureException" | "flush">;

export class BackendSentryService implements BackendSentryServiceInterface {
  private clientPromise: Promise<BackendSentryClient | null> | null = null;

  constructor(
    private readonly deps: {
      dsn: string;
      isEnabled(): boolean;
      getEnvironment(): string;
    },
  ) {}

  captureException(error: unknown, options: BackendSentryCaptureOptions): void {
    runDetachedReport(
      this.captureEffect({ error, options, flush: false }),
      () => {
        console.warn("Backend Sentry capture failed");
      },
    );
  }

  captureExceptionAndFlush(
    error: unknown,
    options: BackendSentryCaptureOptions,
  ): Promise<boolean> {
    return runBoundaryEffect(
      this.captureEffect({ error, options, flush: true }),
    );
  }

  private captureEffect({
    error,
    options,
    flush,
  }: {
    error: unknown;
    options: BackendSentryCaptureOptions;
    flush: boolean;
  }) {
    return Effect.gen({ self: this }, function* () {
      const failure = reportableFailure(error);
      if (!failure || failure.error instanceof RequestCancelledError)
        return false;
      const client = yield* Effect.tryPromise({
        try: () => this.getClient(),
        catch: (error) => error,
      });
      if (!client) return false;
      client.captureException(failure.error, {
        originalException: failure.error,
        captureContext: {
          tags: {
            ...options.tags,
            context: options.context,
            "failure-kind": failure.kind,
          },
          extra: options.extras,
          fingerprint: options.fingerprint,
        },
      });
      if (!flush) return true;
      return yield* Effect.tryPromise({
        try: () => client.flush(10_000),
        catch: (error) => error,
      });
    });
  }

  private async getClient(): Promise<BackendSentryClient | null> {
    // MEMEX_DISABLE_SENTRY=1 turns off error reporting for the whole
    // process, whatever the caller's isEnabled says (E2E test backends).
    if (getEnv("MEMEX_DISABLE_SENTRY") === "1" || !this.deps.isEnabled()) {
      return null;
    }

    // The SDK loads with the first captured error, not with every
    // function bundle that imports this service.
    if (!this.clientPromise) {
      this.clientPromise = import("@sentry/browser")
        .then(
          ({ BrowserClient, defaultStackParser, makeFetchTransport }) =>
            new BrowserClient({
              dsn: this.deps.dsn,
              enabled: true,
              environment: this.deps.getEnvironment(),
              transport: makeFetchTransport,
              stackParser: defaultStackParser,
              integrations: [],
              beforeSend: privateSentryEvent,
            }),
        )
        .catch((error: unknown) => {
          this.clientPromise = null;
          throw error;
        });
    }

    return this.clientPromise;
  }
}
