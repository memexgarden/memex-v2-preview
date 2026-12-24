import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, onTestFinished, vi } from "vitest";
import { createEmptyXDeveloperCredentials } from "@app/common/features/core/utils/social-media/x-developer-credentials";
import { runFunctionHandler } from "../../core/handlers/handler-effect";
import type {
  BackendLogicDeps,
  FunctionHandlerDeps,
} from "../../core/handlers/types";
import { createContentApiWorkflow } from "../../core/live/create-content-api-workflow";
import {
  createRedditService,
  createTwitterService,
  createYoutubeChannelService,
  createYoutubeTranscriptService,
} from "../../core/live/create-social-services";
import { providerResponseTape } from "../../core/live/provider-response-tape";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { SocialContentProviderService } from "../../social-content/services/social-content-provider-service";
import type { SocialContentProviderConfig } from "../../social-content/utils/provider-config";
import { getContent, getContentOptions } from "./get-content";

/** The real preview in front of a local social provider that never answers. */
async function startProvider(own: Partial<BackendLogicDeps["services"]> = {}) {
  const requested = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  const xTokens: unknown[] = [];
  let requests = 0;
  const server = createServer((request, response) => {
    requests += 1;
    xTokens.push(request.headers["x-upstream-bearer-token"]);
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
    operations: ["reddit-post", "x-post", "youtube-video", "youtube-channel"],
    // Longer than a test, so only a cancelled request closes.
    requestTimeoutMs: 60_000,
  };
  const provider = new SocialContentProviderService({
    config,
    responseTape: providerResponseTape,
  });
  const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
  const backendSentry = { captureException: vi.fn() };
  const save = vi.fn();
  const deps = {
    storage: {
      contentFetches: { save },
      pageInteractions: {},
      twitterCredentials: {
        getCredentialsForDispatch: async () => ({
          status: { configured: true, valid: true },
          credentials: {
            ...createEmptyXDeveloperCredentials(),
            apiKey: "own-key",
            apiKeySecret: "own-secret",
          },
        }),
      },
    },
    services: {
      logger,
      backendSentry,
      reddit: createRedditService({
        acquire: (...input) => provider.acquire(...input),
        config,
      }),
      youtubeTranscripts: createYoutubeTranscriptService(provider),
      youtubeChannels: createYoutubeChannelService(provider),
      twitter: createTwitterService(provider),
      ...own,
    },
  } as unknown as BackendLogicDeps;
  const contentApiWorkflow = createContentApiWorkflow(
    deps,
    true,
    () => ({}) as never,
  );
  const preview = (url: string) => {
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
        contentApiWorkflow,
      } as unknown as FunctionHandlerDeps,
      options: getContentOptions,
    });
    return { result, leave: () => controller.abort() };
  };
  return {
    preview,
    requested,
    closed,
    save,
    logger,
    backendSentry,
    xTokens,
    requestCount: () => requests,
  };
}

it.each([
  "https://www.reddit.com/r/Supplements/comments/1n7e3n9/largest_summary_of_supplements_for_depression/",
  "https://www.youtube.com/watch?v=DIa0MYJzM5I",
])(
  "closes the social provider request when the caller of a preview leaves: %s",
  async (url) => {
    const provider = await startProvider();
    const { result, leave } = provider.preview(url);
    await provider.requested.promise;
    leave();

    await expect(result).rejects.toBeInstanceOf(RequestCancelledError);
    await provider.closed.promise;
    // The steps behind the request end in the same turns as its close.
    await new Promise((resolve) => setImmediate(resolve));
    expect(provider.requestCount()).toBe(1);
    expect(provider.save).not.toHaveBeenCalled();
    expect(provider.logger.error).not.toHaveBeenCalled();
    expect(provider.backendSentry.captureException).not.toHaveBeenCalled();
  },
);

it("keeps the shared token refresh of own X keys when one caller leaves", async () => {
  const refreshStarted = Promise.withResolvers<void>();
  const token = Promise.withResolvers<string>();
  const requestAppBearerToken = vi.fn(() => {
    refreshStarted.resolve();
    return token.promise;
  });
  const provider = await startProvider({
    xOwnKeys: { requestAppBearerToken, getAuthenticatedAccount: vi.fn() },
  });
  const post = "https://x.com/mollycantillon/status/2038284524535316686";
  const first = provider.preview(post);
  const second = provider.preview(post);
  await refreshStarted.promise;
  first.leave();
  await expect(first.result).rejects.toBeInstanceOf(RequestCancelledError);

  token.resolve("own-app-token");
  await provider.requested.promise;
  second.leave();
  await expect(second.result).rejects.toBeInstanceOf(RequestCancelledError);
  await provider.closed.promise;
  expect(requestAppBearerToken).toHaveBeenCalledOnce();
  expect(provider.xTokens).toEqual(["own-app-token"]);
});
