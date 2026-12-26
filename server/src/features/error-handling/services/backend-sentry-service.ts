import type { BrowserClient } from "@sentry/browser";
import { Deferred, Effect } from "effect";
import {
  reportableFailure,
  runDetachedReport,
} from "@app/common/features/error-handling/utils/failure-report";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { getCurrentFunction } from "../../core/utils/current-function";
import { getEnv } from "../../core/utils/env";
import { backendSentryEvent } from "../utils/backend-sentry-event";
import type {
  BackendSentryCaptureOptions,
  BackendSentryServiceInterface,
} from "../types";

type BackendSentryClient = Pick<BrowserClient, "captureException" | "flush">;

export class BackendSentryService implements BackendSentryServiceInterface {
  private client?: Deferred.Deferred<BackendSentryClient, unknown>;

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
  ): Effect.Effect<boolean, unknown> {
    return this.captureEffect({ error, options, flush: true });
  }

  private captureEffect({
    error,
    options,
    flush,
  }: {
    error: unknown;
    options: BackendSentryCaptureOptions;
    flush: boolean;
  }): Effect.Effect<boolean, unknown> {
    const functionName = getCurrentFunction();
    return Effect.gen({ self: this }, function* () {
      const failure = reportableFailure(error);
      if (!failure || failure.error instanceof RequestCancelledError)
        return false;
      const client = yield* this.getClient();
      if (!client) return false;
      client.captureException(failure.error, {
        originalException: failure.error,
        captureContext: {
          tags: {
            ...options.tags,
            context: options.context,
            "failure-kind": failure.kind,
            ...(functionName ? { function: functionName } : {}),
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

  private getClient(): Effect.Effect<BackendSentryClient | null, unknown> {
    return Effect.suspend(() => {
      if (getEnv("MEMEX_DISABLE_SENTRY") === "1" || !this.deps.isEnabled()) {
        return Effect.succeed(null);
      }
      if (this.client) return Deferred.await(this.client);

      // A report can time out while other reports still need the same client.
      const client = Deferred.makeUnsafe<BackendSentryClient, unknown>();
      this.client = client;
      const load = Effect.tryPromise({
        try: () => import("@sentry/browser"),
        catch: (error) => error,
      }).pipe(
        Effect.map(
          ({ BrowserClient, defaultStackParser, makeFetchTransport }) =>
            new BrowserClient({
              dsn: this.deps.dsn,
              enabled: true,
              environment: this.deps.getEnvironment(),
              transport: makeFetchTransport,
              stackParser: defaultStackParser,
              integrations: [],
              beforeSend: backendSentryEvent,
            }),
        ),
        Effect.onError(() =>
          Effect.sync(() => {
            this.client = undefined;
          }),
        ),
        Deferred.into(client),
      );
      return Effect.forkDetach(load).pipe(
        Effect.andThen(Deferred.await(client)),
      );
    });
  }
}
