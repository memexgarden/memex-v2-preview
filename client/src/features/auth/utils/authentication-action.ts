import { Effect } from "effect";
import type { AuthOperationContext } from "./operation-context";

/** Captures a failed sign-in or account security step, which still fails. */
export function authenticationAction<A>(
  { errorHandling }: Pick<AuthOperationContext, "errorHandling">,
  context: string,
  operation: Effect.Effect<A, unknown>,
): Effect.Effect<A, unknown> {
  return operation.pipe(
    Effect.tapError((error) =>
      Effect.sync(() =>
        errorHandling.captureError(error, { context, errorClass: "red" }),
      ),
    ),
  );
}
