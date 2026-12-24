import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, onTestFinished, vi } from "vitest";
import { runFunctionHandler } from "../../core/handlers/handler-effect";
import type {
  BackendLogicDeps,
  FunctionHandlerDeps,
} from "../../core/handlers/types";
import { createContentApiWorkflow } from "../../core/live/create-content-api-workflow";
import {
  createRedditService,
  createYoutubeChannelService,
  createYoutubeTranscriptService,
} from "../../core/live/create-social-services";
import { providerResponseTape } from "../../core/live/provider-response-tape";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { SocialContentProviderService } from "../../social-content/services/social-content-provider-service";
import type { SocialContentProviderConfig } from "../../social-content/utils/provider-config";
import { getContent, getContentOptions } from "./get-content";

/** The real preview in front of a local social provider that never answers. */
async function startPreview(url: string) {
  const requested = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  let requests = 0;
  const server = createServer((_request, response) => {
    requests += 1;
    response.on("close", () => closed.resolve());
    requested.resolve();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const config: SocialContentProviderConfig = {
    mode: "memex",
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    apiKey: "test",
    operations: ["reddit-post", "youtube-video", "youtube-channel"],
    requestTimeoutMs: 5_000,
  };
  const provider = new SocialContentProviderService({
    config,
    responseTape: providerResponseTape,
  });
  const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
  const backendSentry = { captureException: vi.fn() };
  const save = vi.fn();
  const deps = {
    storage: { contentFetches: { save }, pageInteractions: {} },
    services: {
      logger,
      backendSentry,
      reddit: createRedditService({
        acquire: (...input) => provider.acquire(...input),
        config,
      }),
      youtubeTranscripts: createYoutubeTranscriptService(provider),
      youtubeChannels: createYoutubeChannelService(provider),
    },
  } as unknown as BackendLogicDeps;
  const controller = new AbortController();
  const result = runFunctionHandler({
    handler: getContent,
    input: { url, mode: "fetch" as const },
    deps: {
      userId: "00000000-0000-4000-8000-000000000001",
      request: new Request("https://memex.test/get-content", {
        method: "POST",
        signal: controller.signal,
      }),
      contentApiWorkflow: createContentApiWorkflow(
        deps,
        true,
        () => ({}) as never,
      ),
    } as unknown as FunctionHandlerDeps,
    options: getContentOptions,
  });
  return {
    result,
    controller,
    requested,
    closed,
    save,
    logger,
    backendSentry,
    requestCount: () => requests,
  };
}

it.each([
  "https://www.reddit.com/r/Supplements/comments/1n7e3n9/largest_summary_of_supplements_for_depression/",
  "https://www.youtube.com/watch?v=DIa0MYJzM5I",
])(
  "closes the social provider request when the caller of a preview leaves: %s",
  async (url) => {
    const preview = await startPreview(url);
    await preview.requested.promise;
    preview.controller.abort();

    await expect(preview.result).rejects.toBeInstanceOf(RequestCancelledError);
    await preview.closed.promise;
    // The provider steps behind the request end in the same turns as its close.
    await new Promise((resolve) => setImmediate(resolve));
    expect(preview.requestCount()).toBe(1);
    expect(preview.save).not.toHaveBeenCalled();
    expect(preview.logger.error).not.toHaveBeenCalled();
    expect(preview.backendSentry.captureException).not.toHaveBeenCalled();
  },
);
