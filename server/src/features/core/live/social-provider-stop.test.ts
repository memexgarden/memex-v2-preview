import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { expect, it, onTestFinished, vi } from "vitest";
import type { MemexV1Projection } from "../../memex-v1-migration/utils/contracts";
import { selectRepresentativeContent } from "../../memex-v1-migration/utils/representative-content-selection";
import { hydrateSaveContentEntity } from "../../page-interactions/utils/hydrate-save-content-entity";
import type { BackendDatabaseClient } from "../database/database";
import type { FunctionHandlerDeps } from "../handlers/types";
import type { BackendStorageModules } from "../types";
import { runBoundaryEffect } from "../utils/boundary-effect";
import { createBackendServices } from "./backend-services";
import { createInstagramContentDataLogic } from "./create-instagram-content-data";
import { createSocialSaveWorkflow } from "./create-social-save-workflow";
import { createYoutubeSaveEnrichmentWorkflow } from "./create-youtube-workflows";
import { createTwitterLogic } from "./x-workflows";
import { TiktokSaveLogic } from "../../tiktok/logic/tiktok-save-logic";

/** The composed Services in front of a social provider that never answers. */
async function startSilentProvider(requestCount = 1) {
  const requested = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  const requests: string[] = [];
  let open = 0;
  const server = createServer((request, response) => {
    requests.push(request.url ?? "");
    open += 1;
    response.on("close", () => {
      open -= 1;
      if (open === 0) closed.resolve();
    });
    if (requests.length === requestCount) requested.resolve();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    vi.unstubAllEnvs();
    server.close();
    server.closeAllConnections();
  });
  const { port } = server.address() as AddressInfo;
  vi.stubEnv("MEMEX_SOCIAL_PROVIDER_MODE", "memex");
  vi.stubEnv("MEMEX_SOCIAL_API_KEY", "test");
  vi.stubEnv("MEMEX_SOCIAL_API_URL", `http://127.0.0.1:${port}`);

  const services = createBackendServices({ db: {} as BackendDatabaseClient });
  const deps = {
    services,
    socialSaveWorkflow: createSocialSaveWorkflow({
      services,
      instagramContentData: createInstagramContentDataLogic(services),
      twitter: createTwitterLogic({
        services,
        storage: {} as BackendStorageModules,
      }),
    }),
    youtubeSaveEnrichmentWorkflow: createYoutubeSaveEnrichmentWorkflow(),
    tiktokSaveWorkflow: new TiktokSaveLogic({ tiktok: services.tiktok }),
  } as unknown as FunctionHandlerDeps;
  return { deps, requested, closed, requests };
}

it.each([
  ["facebook", "https://www.facebook.com/a/posts/1", "1"],
  ["instagram", "https://www.instagram.com/p/CuZsgfKLyiX/", "CuZsgfKLyiX"],
  ["instagramProfile", "https://www.instagram.com/zuck/", "zuck"],
  [
    "linkedin",
    "https://www.linkedin.com/feed/update/urn:li:activity:7000000000000000000/",
    "linkedIn:7000000000000000000",
  ],
  [
    "linkedinCompany",
    "https://www.linkedin.com/company/anthropicresearch/",
    "anthropicresearch",
  ],
  [
    "reddit",
    "https://www.reddit.com/r/programming/comments/1abcde/title/",
    "1abcde",
  ],
  [
    "subreddit",
    "https://www.reddit.com/r/programming/",
    "subreddit:programming",
  ],
  [
    "tiktok",
    "https://www.tiktok.com/@scout2015/video/6718335390845095173",
    "6718335390845095173",
  ],
  ["youtube", "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"],
  [
    "youtubeChannel",
    "https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw",
    "UCuAXFkgsw1L7xaCfnd5JJOw",
  ],
  ["twitter", "https://x.com/jack/status/20", "20"],
  ["twitterProfile", "https://x.com/jack", "jack"],
  ["rumble", "https://rumble.com/v1abcd-title.html", "v1abcd"],
  ["rumbleChannel", "https://rumble.com/c/memex", "c/memex"],
])(
  "closes the provider request when the save of a %s URL stops",
  async (contentType, url, externalId) => {
    // A video needs its data and its captions, the other content one answer.
    const requestCount = contentType === "youtube" ? 2 : 1;
    const { deps, requested, closed, requests } =
      await startSilentProvider(requestCount);
    const caller = new AbortController();
    const hydration = runBoundaryEffect(
      hydrateSaveContentEntity({
        payload: { data: { type: contentType, url } },
        contentType,
        externalId,
        existingEntity: null,
        authUserId: "",
        deps,
      } as unknown as Parameters<typeof hydrateSaveContentEntity>[0]),
      caller,
    );
    await Promise.race([requested.promise, hydration]);
    caller.abort();

    await expect(hydration).rejects.toThrow("Request cancelled");
    await Promise.race([
      closed.promise,
      delay(4_000).then(() => expect.fail("The request is still open")),
    ]);
    expect(requests).toHaveLength(requestCount);
  },
);

it("closes the provider request when the choice of the best content of a v1 import stops, and tries no other page", async () => {
  const { deps, requested, closed, requests } = await startSilentProvider();
  const pages = ["1", "2", "3"].map((post) => ({
    sourceId: post,
    contentId: post,
    sourceContentType: "linkedin",
    contentType: "linkedin",
    sourceCreatedAt: "2024-01-01T00:00:00.000Z",
    url: `https://www.linkedin.com/feed/update/urn:li:activity:700000000000000000${post}/`,
  }));
  const fullProjection = {
    content: pages,
    tags: [],
    annotations: [{ id: "note", parentContentId: "1", comment: "Note" }],
    contentTagRelationships: [],
    annotationTagRelationships: [],
  } as unknown as MemexV1Projection;
  const caller = new AbortController();
  const selection = runBoundaryEffect(
    selectRepresentativeContent(
      { backendContext: deps, createFunctionDeps: () => deps } as Parameters<
        typeof selectRepresentativeContent
      >[0],
      { run: { destination_user_id: "user" }, fullProjection },
    ),
    caller,
  );
  await Promise.race([requested.promise, selection]);
  caller.abort();

  await expect(selection).rejects.toThrow("Request cancelled");
  await Promise.race([
    closed.promise,
    delay(4_000).then(() => expect.fail("The request is still open")),
  ]);
  // A later page would be requested at once.
  await delay(200);
  expect(requests).toHaveLength(1);
});
