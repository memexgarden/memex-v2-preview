import { Effect } from "effect";
import type { Dependencies } from "../logic/search-background-logic";
import type { SearchBackgroundRemoteInterface } from "../logic/types";

type FeedbackInput = Parameters<
  SearchBackgroundRemoteInterface["submitNamedEntityFeedback"]
>[0];

/** Saves the feedback of the signed-in account and reports a failure. */
export const submitNamedEntityFeedback = (
  params: FeedbackInput,
  { services, storage }: Pick<Dependencies, "services" | "storage">,
): Effect.Effect<void, unknown> =>
  Effect.gen(function* () {
    const user = yield* Effect.tryPromise({
      try: () => services.auth.getCurrentUser(),
      catch: (error) => error,
    });
    if (!user) return yield* Effect.fail(new Error("User not authenticated"));
    yield* Effect.tryPromise({
      try: () =>
        storage.pageInteractions.submitNamedEntityFeedback({
          user_id: user.uid,
          ...params,
        }),
      catch: (error) => error,
    });
  }).pipe(
    Effect.tapError((error) =>
      Effect.sync(() =>
        services.errorHandling.captureError(error, {
          errorClass: "yellow",
          context: "search:submit-named-entity-feedback-failed",
        }),
      ),
    ),
  );
