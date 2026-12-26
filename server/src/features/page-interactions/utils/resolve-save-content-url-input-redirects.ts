import { Effect } from "effect";
import type {
  FunctionHandlerDeps,
  SaveContentUrlInput,
} from "./save-content-entity-shared";

import { shouldResolveRedditUrlRedirects } from "./should-resolve-reddit-url-redirects";

export function resolveSaveContentUrlInputRedirects(
  payload: SaveContentUrlInput,
  deps: { services: Pick<FunctionHandlerDeps["services"], "reddit"> },
): Effect.Effect<SaveContentUrlInput, unknown> {
  if (!shouldResolveRedditUrlRedirects(payload.data.url)) {
    return Effect.succeed(payload);
  }
  return deps.services.reddit
    .resolveShareUrl(payload.data.url)
    .pipe(
      Effect.map((url) =>
        url === payload.data.url
          ? payload
          : { ...payload, data: { ...payload.data, url } },
      ),
    );
}
