import { Effect } from "effect";
import type { ToolWebPlatform } from "../types";

/** Starts the web platform for a tool, with an anonymous user when nobody is signed in. */
export function openToolSession(
  loadWebPlatform: () => Promise<ToolWebPlatform>,
): Effect.Effect<
  { bgModules: ToolWebPlatform["bgModules"]; userId: string | undefined },
  unknown
> {
  return Effect.gen(function* () {
    const { bgModules } = yield* Effect.tryPromise({
      try: loadWebPlatform,
      catch: (error) => error,
    });
    const user = yield* Effect.tryPromise({
      try: () => bgModules.auth.ensureAnonymousUser(),
      catch: (error) => error,
    });
    return { bgModules, userId: user?.id };
  });
}
