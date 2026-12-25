import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { expect, it, onTestFinished, vi } from "vitest";
import { hydrateSaveContentEntity } from "../../page-interactions/utils/hydrate-save-content-entity";
import type { BackendDatabaseClient } from "../database/database";
import type { FunctionHandlerDeps } from "../handlers/types";
import { runBoundaryEffect } from "../utils/boundary-effect";
import { createBackendServices } from "./backend-services";
import { createInstagramContentDataLogic } from "./create-instagram-content-data";
import { createSocialSaveWorkflow } from "./create-social-save-workflow";

/** The composed Services in front of a social provider that never answers. */
async function startSilentProvider() {
  const requested = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  const requests: string[] = [];
  const server = createServer((request, response) => {
    requests.push(request.url ?? "");
    response.on("close", () => closed.resolve());
    requested.resolve();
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
      twitter: {} as never,
    }),
  } as FunctionHandlerDeps;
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
])(
  "closes the provider request when the save of a %s URL stops",
  async (contentType, url, externalId) => {
    const { deps, requested, closed, requests } = await startSilentProvider();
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
    expect(requests).toHaveLength(1);
  },
);
