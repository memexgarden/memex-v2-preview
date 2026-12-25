import type { Server } from "node:http";
import { Effect, Exit, Option, Scope } from "effect";
import type { createProviderRuntime } from "./create-provider-runtime";

type ProviderRuntime = ReturnType<typeof createProviderRuntime>;

/** The platform kills the process 60 seconds after the stop signal. */
const STOP_LIMIT = "55 seconds";
/** A run saves its answer after its state, so the state must not take all. */
const STATE_TRANSFER_LIMIT = "30 seconds";

/**
 * The provider accepts a refresh token only once. An exit before the save of
 * its successor, or of a finished login, forces the user to connect again.
 */
function awaitCredentialSaves(runtime: ProviderRuntime): Effect.Effect<void> {
  return Effect.gen(function* () {
    while (hasUnsavedCredentials(runtime)) yield* Effect.sleep("50 millis");
  });
}

function hasUnsavedCredentials({
  credentials,
  subscriptionAuth,
}: ProviderRuntime): boolean {
  return (
    credentials.hasActiveRefreshes() || subscriptionAuth.hasActiveCeremonies()
  );
}

/** Ends when the process can exit without the loss of a run or a credential. */
export function stopProviderRuntime(params: {
  runtime: ProviderRuntime;
  server: Server;
  pendingRequests: ReadonlySet<Promise<void>>;
  processScope: Scope.Closeable;
}): Effect.Effect<void> {
  const { runtime, server, pendingRequests, processScope } = params;
  return Effect.gen(function* () {
    const serverClosed = server.listening
      ? new Promise<void>((resolve) => {
          server.close(() => resolve());
        })
      : Promise.resolve();
    runtime.modelCatalogRefresh.stop();
    runtime.subscriptionKeepAlive.stop();
    runtime.autoTaggingRetry.stop();
    runtime.subscriptionAuth.shutdown();
    runtime.credentials.shutdown();
    yield* Effect.forkChild(
      Effect.sleep(STATE_TRANSFER_LIMIT).pipe(
        Effect.andThen(
          Effect.sync(() =>
            runtime.stateTransfers.abort(
              new Error("Provider runtime is shutting down"),
            ),
          ),
        ),
      ),
    );
    const settled = yield* Effect.all(
      [
        runtime.processes.shutdown(),
        runtime.executionCoordinator.shutdown().pipe(Effect.ignore),
        runtime.modelCatalogRefresh.awaitDiscoveries(),
        awaitCredentialSaves(runtime),
        ...Array.from(pendingRequests, (pending) =>
          Effect.promise(() => pending).pipe(Effect.ignore),
        ),
      ],
      { concurrency: "unbounded" },
    ).pipe(
      Effect.andThen(runtime.autoTaggingRetry.settled()),
      Effect.timeoutOption(STOP_LIMIT),
    );
    if (Option.isSome(settled)) {
      yield* Scope.close(processScope, Exit.void);
    } else {
      // The scope would wait for the same work again.
      console.error("[provider-runtime] stop_unfinished", {
        processes: runtime.processes.hasActiveProcesses(),
        requests: pendingRequests.size > 0,
        modelDiscoveries: runtime.modelCatalogRefresh.hasActiveWork(),
        credentials: hasUnsavedCredentials(runtime),
        executions: runtime.executionCoordinator.hasActiveExecutions(),
        autoTaggingRetry: runtime.autoTaggingRetry.hasActiveWork(),
      });
    }
    server.closeIdleConnections?.();
    server.closeAllConnections();
    yield* Effect.promise(() => serverClosed);
  });
}
