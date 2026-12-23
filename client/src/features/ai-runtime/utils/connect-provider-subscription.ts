import { Cause, Effect, Exit } from "effect";
import type { AiRuntimeConnection } from "@app/common/features/ai-runtime/types";
import type { ConnectProviderSubscription } from "../logic/types";
import type { AiRuntimeSubscriptionCeremony } from "../services/types";

function attempt<A>(run: () => Promise<A>): Effect.Effect<A, unknown> {
  return Effect.tryPromise({ try: run, catch: (error) => error });
}

export const connectProviderSubscription: ConnectProviderSubscription = ({
  aiExecutions,
  provider,
  onSubscriptionRequired,
  onCeremonyUpdate,
}) => {
  const cancellation = new AbortController();
  const { signal } = cancellation;
  let activeCeremonyId: string | null = null;

  const cancelCeremony = (ceremonyId: string) =>
    attempt(() => aiExecutions.cancelSubscription(ceremonyId)).pipe(
      Effect.ignore,
    );

  const cancel = (): void => {
    if (signal.aborted) return;
    cancellation.abort();
    if (activeCeremonyId) Effect.runFork(cancelCeremony(activeCeremonyId));
  };

  const showCeremony = (ceremony: AiRuntimeSubscriptionCeremony): void => {
    if (!signal.aborted) onCeremonyUpdate?.(ceremony);
  };

  const validateConnection = (connection: AiRuntimeConnection) =>
    Effect.gen(function* () {
      const validated = yield* attempt(() =>
        aiExecutions.validateConnection(connection.id),
      );
      if (validated.status !== "connected") {
        return yield* Effect.fail(
          new Error(
            validated.error ??
              "The subscription connection could not be verified.",
          ),
        );
      }
      return validated;
    });

  // The server owns an accepted sign-in, so a cancel must reach it by ID.
  const startCeremony = Effect.gen(function* () {
    const ceremony = yield* attempt(() =>
      aiExecutions.startSubscription({ provider }),
    );
    if (signal.aborted) {
      yield* cancelCeremony(ceremony.id);
    } else {
      activeCeremonyId = ceremony.id;
    }
    return ceremony;
  }).pipe(Effect.uninterruptible);

  const followCeremony = (ceremony: AiRuntimeSubscriptionCeremony) =>
    Effect.gen(function* () {
      showCeremony(ceremony);
      let latest = ceremony;
      const updates = aiExecutions.streamSubscription(ceremony.id, {
        timeoutMs: 0,
        signal,
      });
      while (true) {
        const update = yield* attempt(() => updates.next());
        if (update.done) break;
        latest = update.value;
        showCeremony(latest);
      }
      if (latest.status !== "completed" || !latest.connection) {
        return yield* Effect.fail(
          new Error(
            latest.error ??
              "The subscription connection ended before sign-in completed.",
          ),
        );
      }
      activeCeremonyId = null;
      return yield* validateConnection(latest.connection);
    });

  const reconcileCeremony = (ceremonyId: string, streamError: unknown) =>
    Effect.gen(function* () {
      let failure = streamError;
      const connection = yield* Effect.gen(function* () {
        const reconciled = yield* attempt(() =>
          aiExecutions.getSubscription(ceremonyId, { signal }),
        );
        showCeremony(reconciled);
        if (reconciled.status === "completed" && reconciled.connection) {
          activeCeremonyId = null;
          return yield* validateConnection(reconciled.connection);
        }
        if (reconciled.error) failure = new Error(reconciled.error);
        return null;
        // Preserve the original subscription error if reconciliation fails.
      }).pipe(Effect.catch(() => Effect.succeed(null)));
      return connection ?? (yield* Effect.fail(failure));
    });

  const connect = Effect.gen(function* () {
    const connections = yield* attempt(() =>
      // A lone signal reads as call data, so the default timeout goes with it.
      aiExecutions.listConnections({ signal, timeoutMs: undefined }),
    );
    for (const connection of connections) {
      if (
        connection.provider !== provider ||
        connection.authMode !== "subscription" ||
        connection.status !== "connected"
      ) {
        continue;
      }
      // Try the next saved subscription before asking the user to log in.
      const saved = yield* validateConnection(connection).pipe(
        Effect.catch(() => Effect.succeed(null)),
      );
      if (saved) return saved;
    }

    onSubscriptionRequired?.();
    const ceremony = yield* startCeremony;
    return yield* followCeremony(ceremony).pipe(
      Effect.catch((error) => reconcileCeremony(ceremony.id, error)),
    );
  });

  const result = Effect.runPromiseExit(connect, { signal }).then((exit) => {
    if (signal.aborted) return null;
    if (Exit.isFailure(exit)) throw Cause.squash(exit.cause);
    return exit.value;
  });

  return { result, cancel };
};
