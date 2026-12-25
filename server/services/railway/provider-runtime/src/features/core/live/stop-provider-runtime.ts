import type { Server } from "node:http";
import { Effect, Exit, Scope } from "effect";
import type { createProviderRuntime } from "./create-provider-runtime";

type ProviderRuntime = ReturnType<typeof createProviderRuntime>;

/** A refresh holds its claim for 60 seconds, so no save can take longer. */
const CREDENTIAL_SAVE_LIMIT = "60 seconds";

/**
 * The provider accepts a refresh token only once. An exit before the save of
 * its successor, or of a finished login, forces the user to connect again.
 */
function awaitCredentialSaves({
  credentials,
  subscriptionAuth,
}: Pick<
  ProviderRuntime,
  "credentials" | "subscriptionAuth"
>): Effect.Effect<void> {
  return Effect.gen(function* () {
    while (
      credentials.hasActiveRefreshes() ||
      subscriptionAuth.hasActiveCeremonies()
    ) {
      yield* Effect.sleep("50 millis");
    }
  }).pipe(
    Effect.timeoutOrElse({
      duration: CREDENTIAL_SAVE_LIMIT,
      orElse: () =>
        Effect.sync(() =>
          console.error("[provider-runtime] credential_save_unfinished"),
        ),
    }),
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
    yield* Effect.promise(() => runtime.processes.shutdown());
    yield* Effect.all(
      [
        runtime.executionCoordinator.shutdown().pipe(Effect.ignore),
        runtime.modelCatalogRefresh.awaitDiscoveries(),
        awaitCredentialSaves(runtime),
        ...Array.from(pendingRequests, (pending) =>
          Effect.promise(() => pending).pipe(Effect.ignore),
        ),
      ],
      { concurrency: "unbounded" },
    );
    yield* Effect.promise(() => runtime.autoTaggingRetry.settled());
    yield* Scope.close(processScope, Exit.void);
    server.closeIdleConnections?.();
    server.closeAllConnections();
    yield* Effect.promise(() => serverClosed);
  });
}
