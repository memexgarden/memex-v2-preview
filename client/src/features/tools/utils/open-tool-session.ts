import { Effect } from "effect";
import type { ToolWebPlatform } from "../types";

/** Starts the web platform for a tool, with an anonymous user when nobody is signed in. */
export function openToolSession(
  loadWebPlatform: () => Promise<ToolWebPlatform>,
): Effect.Effect<ToolWebPlatform["bgModules"], unknown> {
  return Effect.gen(function* () {
    const { bgModules } = yield* Effect.tryPromise({
      try: loadWebPlatform,
      catch: (error) => error,
    });
    yield* Effect.tryPromise({
      try: () => bgModules.auth.ensureAnonymousUser(),
      catch: (error) => error,
    });
    return bgModules;
  });
}
