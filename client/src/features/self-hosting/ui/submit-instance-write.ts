import { Effect } from "effect";

/**
 * Signs in again and sends what the admin asked for. Rule W: this finishes
 * also when the page closes.
 */
export function submitInstanceWrite<SignIn, Result>(params: {
  signIn: Effect.Effect<SignIn, unknown>;
  write: (signIn: SignIn) => Effect.Effect<Result, unknown>;
}): Effect.Effect<Result, unknown> {
  return Effect.uninterruptible(Effect.flatMap(params.signIn, params.write));
}
