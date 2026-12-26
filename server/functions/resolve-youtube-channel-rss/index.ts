import { Effect } from "effect";
import {
  createFunctionHandler,
  type WrapperOptions,
} from "../_shared/wrapper.ts";
import { YoutubeChannelRssError } from "./errors.ts";
import { YoutubeChannelRssLogic } from "./logic.ts";
import { YoutubeChannelRssService } from "./services.ts";
import type {
  ResolveYoutubeChannelRssInput,
  ResolveYoutubeChannelRssOutput,
} from "./types.ts";

const options: WrapperOptions = {
  requiresAuth: false,
  anonymousAccessAllowed: true,
  cancelOnDisconnect: true,
};

const logic = new YoutubeChannelRssLogic(
  new YoutubeChannelRssService(globalThis.fetch.bind(globalThis)),
);

function resolveYoutubeChannelRss(
  input: ResolveYoutubeChannelRssInput,
): Effect.Effect<ResolveYoutubeChannelRssOutput | Response, unknown> {
  return logic.execute(input).pipe(
    Effect.catch((error) =>
      error instanceof YoutubeChannelRssError
        ? Effect.succeed(
            new Response(JSON.stringify({ error: error.message }), {
              status: error.status,
              headers: { "Content-Type": "application/json" },
            }),
          )
        : Effect.fail(error),
    ),
  );
}

export default createFunctionHandler(options, resolveYoutubeChannelRss);
