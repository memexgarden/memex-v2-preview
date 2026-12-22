import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";

/** Without Jev a search neither classifies its query nor reranks its results. */
export const hasJevKeyEffect = ({
  services,
}: Pick<FunctionHandlerDeps, "services">): Effect.Effect<boolean, unknown> =>
  services.typeSafe.hasApiKey()
    ? Effect.succeed(true)
    : Effect.tryPromise({
        try: () => services.openRouter.supportsChat(),
        catch: (error) => error,
      });
