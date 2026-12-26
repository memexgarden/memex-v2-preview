import { loadFacebookTomBilyeuPostFixture } from "@app/common/features/testing/utils/facebook-fixtures";
import { expect, onTestFinished, vi } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import type { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { loadTweetYoutubeReferenceFixture } from "../../twitter/testing/fixtures";
import { parseTweetPayload } from "../../twitter/utils/parse-tweet-payload";
import { loadYoutubeTweetReferenceFixture } from "../../youtube/testing/fixtures";
import { buildCanonicalChunkSpecsForIndexing } from "../indexing/shared/canonical-chunks";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { persistSelectorChunks } from "../indexing/shared/selector-chunks";
import { PostgrestSearchService } from "../services/postgrest-search-service";
import { SearchContentApiLogic } from "../logic/search-content-api-logic";
import { StreamSearchLogic } from "../logic/stream-search-logic";
import type { SearchFlowInput } from "../logic/types";
import type { OpenRouterServiceInterface } from "../../open-router/types";
import type { TypeSafeServiceInterface } from "../../typesafe/services/types";
import { runSearchFlow } from "./search-workflow";

export const settled = () => new Promise((resolve) => setTimeout(resolve, 100));
const query = "Claude";
const scopeRead = "qdrant_search_content_scope_v1";
const { youtubeUrl, tweetId, tweetPayload } =
  loadTweetYoutubeReferenceFixture();
const { videoInfo, transcriptSegments } = loadYoutubeTweetReferenceFixture();
export const transcript = { en: transcriptSegments };
/**
 * A recorded video, the post about it and a post on another site. Each names
 * Claude. They are saved without an external ID, because tests that run together
 * cannot save the same ID.
 */
const recordedItems = [
  {
    type: "youtube",
    text: { title: videoInfo.title, description: videoInfo.description },
    media: [{ type: "video", url: youtubeUrl, transcript }],
  },
  {
    type: "twitter",
    text: { text: parseTweetPayload(tweetPayload, tweetId).text },
  },
  {
    type: "facebook",
    text: { text: loadFacebookTomBilyeuPostFixture().expected.text },
  },
];

/**
 * A user who saved the recorded items in the test backend. The test can hold or
 * replace the answers to one kind of request. With `isIndexed: false`, the items
 * wait for the search index until the test calls `indexItem`.
 */
export async function createRecordedSearch(
  backend: Awaited<ReturnType<typeof createTestBackend>>,
  rerankModel?: OpenRouterServiceInterface["chat"],
  jev?: TypeSafeServiceInterface,
  { isIndexed = true } = {},
) {
  let openRequests = 0;
  onTestFinished(async () => {
    // A search writes its caches and its event after it answers.
    await settled();
    await vi.waitFor(() => expect(openRequests).toBe(0));
    await backend.close();
  });
  pointBackendCodeAtNamespace(backend);
  const user = await backend.createUser();

  const requests: string[] = [];
  const held: Array<AbortSignal | null | undefined> = [];
  const released = Promise.withResolvers<void>();
  const chunkReadOrAbort = Promise.withResolvers<void>();
  const responseReady = Promise.withResolvers<void>();
  const control: {
    hold?: string;
    holdResponse?: string;
    beforeHeldRead?: () => Promise<void>;
    answer?: [string, () => Response];
  } = {};
  const gatedFetch: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const target = url.pathname.includes("/transcript/")
      ? "transcript"
      : url.pathname.split("/").at(-1)!;
    requests.push(target);
    if (
      control.holdResponse &&
      held.length &&
      (target === "content_search_chunks" || target === "content_entities")
    ) {
      chunkReadOrAbort.resolve();
    }
    if (target === control.holdResponse) {
      await control.beforeHeldRead?.();
      const response = await fetch(input, { ...init, signal: null });
      held.push(init?.signal);
      init?.signal?.addEventListener("abort", () => chunkReadOrAbort.resolve());
      responseReady.resolve();
      await released.promise;
      return response;
    }
    if (target === control.hold) {
      held.push(init?.signal);
      await new Promise<void>((resolve, reject) => {
        void released.promise.then(resolve);
        init?.signal?.addEventListener("abort", () =>
          reject(new Error("The request stopped")),
        );
      });
    }
    if (target === control.answer?.[0]) return control.answer[1]();
    openRequests += 1;
    return fetch(input, init).finally(() => {
      openRequests -= 1;
    });
  };

  const reported: unknown[] = [];
  const services = {
    ...createTestBackendServices(),
    search: new PostgrestSearchService({ fetch: gatedFetch }),
  };
  if (rerankModel) {
    // Without a connected AI account, OpenRouter reranks the results.
    services.openRouter.chat = rerankModel;
    services.providerRuntime = undefined;
  }
  if (jev) {
    services.typeSafe = jev;
    services.openRouter.evaluateDecisions = undefined;
  }
  services.backendSentry.captureException = (error) => reported.push(error);
  const depsOf = (signal?: AbortSignal): FunctionHandlerDeps => ({
    ...setupDatabaseDeps({ services, fetch: gatedFetch }),
    userId: user.id,
    request: new Request(backend.stack.apiUrl, { signal }),
    getApiUrl: () => backend.stack.apiUrl,
  });

  const deps = depsOf();
  const indexItem = async (entityId: string) =>
    runBoundaryEffect(
      deps.searchWorkflow.syncSearchContentChunks({
        entityId,
        chunks: await deps.storage.search.getSearchChunks({
          contentEntityId: entityId,
        }),
      }),
    );
  const saveItem = async ({
    type,
    text,
    media,
  }: (typeof recordedItems)[number]) => {
    const id = crypto.randomUUID();
    const metadata = await deps.storage.contentBodies.offloadMetadataBodies(
      id,
      { ...text, media },
    );
    await backend.db.query(
      `insert into public.content_entities (id, type, user_id, metadata)
       values ($1, $2, $3, $4::jsonb)`,
      [id, type, user.id, JSON.stringify(metadata)],
    );
    const { rows } = await backend.db.query<{ id: string }>(
      `insert into public.user_content_entities (user_id, content_id)
       values ($1, $2) returning id`,
      [user.id, id],
    );
    await runBoundaryEffect(
      persistSelectorChunks({
        deps,
        userId: user.id,
        parentContentEntityId: id,
        parentLibraryId: rows[0].id,
        parentContentType: type,
        skipStaleCleanup: true,
        selectorChunks: await runBoundaryEffect(
          buildCanonicalChunkSpecsForIndexing({
            deps,
            contentEntityId: id,
            contentType: type,
            externalId: null,
            row: { id, type, ...text },
            userId: user.id,
          }),
        ),
      }),
    );
    if (isIndexed) await indexItem(id);
    return id;
  };
  const library = await Promise.all(recordedItems.map(saveItem));
  requests.length = 0;

  return {
    control,
    edgeRuntime: services.edgeRuntime,
    held,
    indexItem,
    library,
    saveCopy: () => saveItem(recordedItems[0]),
    responseReady: responseReady.promise,
    chunkReadOrAbort: chunkReadOrAbort.promise,
    release: released.resolve,
    reported,
    requests,
    stream: (input = {}) => {
      const request = depsOf();
      return runBoundaryEffect(
        new StreamSearchLogic(request).execute(
          { query, limit: 1, enableRerank: false, ...input },
          request,
        ),
      );
    },
    /** A search of the dashboard that does not run the build of the full list. */
    searchPage: (input: SearchFlowInput, limitLooseResults = true) =>
      runSearchFlow(
        { query, limit: 1, enableRerank: false, ...input },
        depsOf(),
        { limitLooseResults },
      ),
    search: (signal?: AbortSignal) => {
      const request = depsOf(signal);
      return new SearchContentApiLogic({
        ...request,
        logResponseTiming: false,
      }).execute({ query, enableRerank: false, responseMode: "full" }, request);
    },
    queryEvents: async () => {
      const { rows } = await backend.db.query(
        "select 1 from public.user_query_events where user_id = $1",
        [user.id],
      );
      return rows.length;
    },
  };
}

export type StreamEvent = {
  type?: string;
  results: Array<{ id: string }>;
  meta: { searchSessionId?: string; searchSessionReused?: boolean };
};
export const parseEvents = (text: string) =>
  text
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as StreamEvent);
