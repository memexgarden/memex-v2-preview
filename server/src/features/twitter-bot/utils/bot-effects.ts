import { Cause, Effect } from "effect";
import type {
  OpenRouterChatOptions,
  OpenRouterServiceInterface,
} from "~/features/open-router/types";

/** Keeps the thrown value as the typed error. */
export function call<A>(
  work: (signal: AbortSignal) => Promise<A>,
): Effect.Effect<A, unknown> {
  return Effect.tryPromise({ try: work, catch: (error) => error });
}

/** An accepted write finishes and reports its result, also when its caller stops. */
export function callWrite<A>(
  work: () => Promise<A>,
): Effect.Effect<A, unknown> {
  return call(work).pipe(Effect.uninterruptible);
}

/** One paid model request. An interruption aborts it. An answer that `parse` rejects is a failure. */
export function chat<A>(
  openRouter: Pick<OpenRouterServiceInterface, "chat">,
  options: Omit<OpenRouterChatOptions, "signal">,
  parse: (content: string) => A,
): Effect.Effect<A, unknown> {
  return call(async (signal) => {
    const response = await openRouter.chat({ ...options, signal });
    return parse(response.content.trim());
  });
}

/** Handles each failure and each unexpected throw. An interruption passes through. */
export function catchFailure<B, E2>(
  handle: (error: unknown) => Effect.Effect<B, E2>,
) {
  return <A, E>(work: Effect.Effect<A, E>): Effect.Effect<A | B, E | E2> =>
    work.pipe(
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterruptsOnly(cause),
        (cause) => handle(Cause.squash(cause)),
      ),
    );
}
