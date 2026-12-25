import { Effect } from "effect";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { expect, it, onTestFinished } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { createEmptyXDeveloperCredentials } from "@app/common/features/core/utils/social-media/x-developer-credentials";
import {
  createRedditService,
  createTwitterService,
  createYoutubeChannelService,
  createYoutubeTranscriptService,
} from "../../core/live/create-social-services";
import { providerResponseTape } from "../../core/live/provider-response-tape";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { generateTestApiKey } from "../../core/tests/test-app-paths";
import { startTestFunctionRuntime } from "../../core/tests/test-function-runtime";
import { createTestBackendServices } from "../../core/tests/test-services";
import type { BackendServicesModules } from "../../core/types";
import { SafeOutboundRequestService } from "../../core/services/safe-outbound-request-service";
import { LinkedInService } from "../../linkedIn/services/linkedin-service";
import { wrapLinkedInService } from "../../social-content/utils/linkedin";
import { SocialContentProviderService } from "../../social-content/services/social-content-provider-service";
import type { SocialContentProviderConfig } from "../../social-content/utils/provider-config";

/** The real server in front of a local social provider that never answers. */
async function startPreviews(own: Partial<BackendServicesModules> = {}) {
  const requested = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  const xTokens: unknown[] = [];
  const server = createServer((request, response) => {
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
    requestTimeoutMs: 600_000,
  };
  const provider = new SocialContentProviderService({
    config,
    responseTape: providerResponseTape,
  });
  const logger = new MemoryLoggerService();
  const reported: unknown[] = [];

  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const apiKey = await generateTestApiKey(user);
  const runtime = await startTestFunctionRuntime(backend.stack, {
    logger,
    backendSentry: {
      captureException: (error) => reported.push(error),
      captureExceptionAndFlush: (error) =>
        Effect.sync(() => reported.push(error) > 0),
    },
    reddit: createRedditService({
      acquire: (...input) => provider.acquireEffect(...input),
      config,
    }),
    youtubeTranscripts: createYoutubeTranscriptService(provider),
    youtubeChannels: createYoutubeChannelService(provider),
    twitter: createTwitterService(provider),
    linkedIn: wrapLinkedInService({
      config: { ...config, mode: "socialcrawl" },
      acquire: (...input) => provider.acquireEffect(...input),
      currentProviderMode: providerResponseTape.currentProviderMode,
      direct: new LinkedInService({
        outbound: new SafeOutboundRequestService(
          (_url, init) => fetch(config.baseUrl, init),
          async () => ["93.184.216.34"],
        ),
      }),
    }),
    ...own,
  });
  onTestFinished(() => runtime.close());

  const preview = (url: string) => {
    const controller = new AbortController();
    const result = fetch(`${runtime.functionsUrl}/get-content`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
      },
      body: JSON.stringify({ url, mode: "fetch" }),
      signal: controller.signal,
    });
    return { result, leave: () => controller.abort() };
  };
  return {
    preview,
    requested,
    closed,
    user,
    logger,
    reported,
    xTokens,
  };
}

it.each([
  "https://www.reddit.com/r/Supplements/comments/1n7e3n9/largest_summary_of_supplements_for_depression/",
  "https://www.youtube.com/watch?v=DIa0MYJzM5I",
  "https://www.linkedin.com/in/dimadurah/",
])(
  "closes the social provider request when the caller of a preview leaves: %s",
  async (url) => {
    const previews = await startPreviews();
    const { result, leave } = previews.preview(url);
    await Promise.race([previews.requested.promise, result]);
    leave();

    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    // The own limit of the LinkedIn request is 8 seconds.
    await Promise.race([
      previews.closed.promise,
      delay(4_000).then(() => expect.fail("The request is still open")),
    ]);
    // The steps behind the request end in the same turns as its close.
    await new Promise((resolve) => setImmediate(resolve));
    expect(previews.xTokens).toHaveLength(1);
    expect(
      previews.logger.entries.filter((entry) => entry.level === "error"),
    ).toEqual([]);
    expect(previews.reported).toEqual([]);
  },
);

it("keeps the shared token refresh of own X keys when one caller leaves", async () => {
  const refreshStarted = Promise.withResolvers<void>();
  const token = Promise.withResolvers<string>();
  let refreshes = 0;
  const previews = await startPreviews({
    xOwnKeys: {
      requestAppBearerToken: () => {
        refreshes += 1;
        refreshStarted.resolve();
        return token.promise;
      },
      getAuthenticatedAccount: () =>
        Promise.reject(new Error("A preview does not check the keys")),
    },
  });
  // Saving keys through the app also caches their token in this process, so
  // the keys go through the real Storage, as before a restart of the server.
  const { storage } = setupDatabaseDeps({
    services: createTestBackendServices(),
  });
  await storage.twitterCredentials.saveCredentials({
    userId: previews.user.id,
    credentials: {
      ...createEmptyXDeveloperCredentials(),
      apiKey: "own-key",
      apiKeySecret: "own-secret",
    },
  });
  const post = "https://x.com/mollycantillon/status/2038284524535316686";
  const first = previews.preview(post);
  const second = previews.preview(post);
  await Promise.race([refreshStarted.promise, first.result, second.result]);
  first.leave();
  await expect(first.result).rejects.toMatchObject({ name: "AbortError" });

  token.resolve("own-app-token");
  await Promise.race([previews.requested.promise, second.result]);
  second.leave();
  await expect(second.result).rejects.toMatchObject({ name: "AbortError" });
  await previews.closed.promise;
  expect(refreshes).toBe(1);
  expect(previews.xTokens).toEqual(["own-app-token"]);
});
