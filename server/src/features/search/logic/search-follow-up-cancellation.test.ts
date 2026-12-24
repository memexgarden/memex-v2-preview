import { loadFacebookTomBilyeuPostFixture } from "@app/common/features/testing/utils/facebook-fixtures";
import { expect, onTestFinished, test, vi } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { loadTweetYoutubeReferenceFixture } from "../../twitter/testing/fixtures";
import { parseTweetPayload } from "../../twitter/utils/parse-tweet-payload";
import { loadYoutubeTweetReferenceFixture } from "../../youtube/testing/fixtures";
import { buildCanonicalChunkSpecsForIndexing } from "../indexing/shared/canonical-chunks";
import { persistSelectorChunks } from "../indexing/shared/selector-chunks";
import { PostgrestSearchService } from "../services/postgrest-search-service";
import { SearchContentApiLogic } from "./search-content-api-logic";
import { StreamSearchLogic } from "./stream-search-logic";

const settled = () => new Promise((resolve) => setTimeout(resolve, 100));
const query = "Claude";
const scopeRead = "qdrant_search_content_scope_v1";
const { youtubeUrl, tweetId, tweetPayload } =
  loadTweetYoutubeReferenceFixture();
const { videoInfo, transcriptSegments } = loadYoutubeTweetReferenceFixture();
const transcript = { en: transcriptSegments };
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
 * replace the answers to one kind of request.
 */
async function setup() {
  const backend = await createTestBackend();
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
  const control: { hold?: string; answer?: [string, () => Response] } = {};
  const gatedFetch: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const target = url.pathname.includes("/transcript/")
      ? "transcript"
      : url.pathname.split("/").at(-1)!;
    requests.push(target);
    if (target === control.answer?.[0]) return control.answer[1]();
    if (target === control.hold) {
      held.push(init?.signal);
      await new Promise<void>((resolve, reject) => {
        void released.promise.then(resolve);
        init?.signal?.addEventListener("abort", () =>
          reject(new Error("The request stopped")),
        );
      });
    }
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
  services.backendSentry.captureException = (error) => reported.push(error);
  const depsOf = (signal?: AbortSignal): FunctionHandlerDeps => ({
    ...setupDatabaseDeps({ services, fetch: gatedFetch }),
    userId: user.id,
    request: new Request(backend.stack.apiUrl, { signal }),
    getApiUrl: () => backend.stack.apiUrl,
  });

  const deps = depsOf();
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
    await persistSelectorChunks({
      deps,
      userId: user.id,
      parentContentEntityId: id,
      parentLibraryId: rows[0].id,
      parentContentType: type,
      skipStaleCleanup: true,
      selectorChunks: await buildCanonicalChunkSpecsForIndexing({
        deps,
        contentEntityId: id,
        contentType: type,
        externalId: null,
        row: { id, type, ...text },
        userId: user.id,
      }),
    });
    await deps.searchWorkflow.syncSearchContentChunks({
      entityId: id,
      chunks: await deps.storage.search.getSearchChunks({
        contentEntityId: id,
      }),
    });
    return id;
  };
  const library = await Promise.all(recordedItems.map(saveItem));
  requests.length = 0;

  return {
    control,
    held,
    library,
    release: released.resolve,
    reported,
    requests,
    stream: (input = {}) => {
      const request = depsOf();
      return new StreamSearchLogic(request).execute(
        { query, limit: 1, enableRerank: false, ...input },
        request,
      );
    },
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

type StreamEvent = {
  type?: string;
  results: Array<{ id: string }>;
  meta: { searchSessionId?: string; searchSessionReused?: boolean };
};
const parseEvents = (text: string) =>
  text
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as StreamEvent);

test.each([
  { page: "the first page", input: {}, ranking: "qdrant_rerank_candidates_v1" },
  {
    page: "a page without a session",
    input: { persistSearchSession: false },
    ranking: "qdrant_hybrid_search_v1",
  },
])("a closed stream stops the search of $page", async ({ input, ranking }) => {
  const world = await setup();
  world.control.hold = ranking;
  const response = await world.stream(input);
  await vi.waitFor(() => expect(world.held).toHaveLength(1));
  const requestsBefore = world.requests.length;

  await response.body?.cancel();

  await vi.waitFor(() => expect(world.held[0]?.aborted).toBe(true));
  await settled();
  expect(world.requests.slice(requestsBefore)).toEqual([]);
  expect(await world.queryEvents()).toBe(0);
  expect(world.reported).toEqual([]);
});

test("a closed stream leaves the search of another stream", async () => {
  const world = await setup();
  world.control.hold = "qdrant_rerank_candidates_v1";
  const [closed, open] = await Promise.all([world.stream(), world.stream()]);
  await vi.waitFor(() => expect(world.held).toHaveLength(1));

  await closed.body?.cancel();
  await settled();
  expect(world.held[0]?.aborted).not.toBe(true);
  world.release();

  const events = parseEvents(await open.text());
  expect(events.map(({ type }) => type)).toEqual([
    "results",
    "complete",
    undefined,
  ]);
  expect(world.library).toContain(events[0].results[0].id);
  expect(world.held).toHaveLength(1);
});

test("a stream that closes after its results keeps the ranked list and the next page", async () => {
  const world = await setup();
  const openPage = async (input: object) => {
    const reader = (await world.stream(input)).body!.getReader();
    const { value } = await reader.read();
    const [page] = parseEvents(new TextDecoder().decode(value));
    return { ...page, close: () => reader.cancel() };
  };
  // A new process rebuilds the first session of a library that has content.
  await (await openPage({ query: "OpenClaw" })).close();
  await (await openPage({ query: "OpenClaw" })).close();
  const first = await openPage({});
  const { searchSessionId } = first.meta;
  await first.close();
  await settled();

  // The second page is ready, so the held read prepares the third page.
  world.control.hold = "get_content_entities";
  const second = await openPage({ offset: 1, searchSessionId });
  await vi.waitFor(() => expect(world.held).toHaveLength(1));
  await second.close();
  await settled();
  world.release();
  const third = await openPage({ offset: 2, searchSessionId });
  await third.close();

  expect(
    [first, second, third].map(({ results }) => results[0].id).sort(),
  ).toEqual(world.library.toSorted());
  expect([second, third].map(({ meta }) => meta.searchSessionReused)).toEqual([
    true,
    true,
  ]);
  expect(world.held).toHaveLength(1);
  expect(world.reported).toEqual([]);
});

test("a full response has the stored transcript", async () => {
  const world = await setup();

  const { results } = await world.search();

  expect(results).toHaveLength(3);
  expect(results.find(({ type }) => type === "youtube")).toMatchObject({
    media: [{ transcript }],
  });
});

const reads = ["content_entities", "transcript"];

test.each(reads)(
  "a client that leaves during the read of %s starts no next read",
  async (current) => {
    const world = await setup();
    world.control.hold = current;
    const client = new AbortController();
    const outcome = expect(world.search(client.signal)).rejects.toThrow(
      RequestCancelledError,
    );
    await vi.waitFor(() => expect(world.held).not.toHaveLength(0));

    client.abort();
    await outcome;
    world.release();
    await settled();

    expect(reads.filter((read) => world.requests.includes(read))).toEqual(
      reads.slice(0, reads.indexOf(current) + 1),
    );
  },
);

const failed = () =>
  Response.json({ message: "the read is down" }, { status: 400 });

test.each(reads)("a failed read of %s fails the search", async (current) => {
  const world = await setup();
  world.control.answer = [current, failed];

  await expect(world.search()).rejects.toMatchObject({
    message: "the read is down",
  });
});

test("a client that leaves stops the early read of the scope", async () => {
  const world = await setup();
  world.control.hold = scopeRead;
  const client = new AbortController();
  const response = world.search(client.signal);
  await vi.waitFor(() => expect(world.held).toHaveLength(1));

  client.abort();

  expect(await response).toMatchObject({
    results: [],
    error: "Request cancelled",
  });
  expect(world.held[0]?.aborted).toBe(true);
  expect(world.requests).not.toContain("qdrant_hybrid_search_v1");
});

test.each([
  { failure: "a failed read", answer: failed, error: "the read is down" },
  {
    failure: "an unreadable scope",
    answer: () => Response.json("no scope"),
    error: "Invalid PostgreSQL search scope",
  },
])("the search gets the error of $failure", async ({ answer, error }) => {
  const world = await setup();
  world.control.answer = [scopeRead, answer];

  expect(await world.search()).toMatchObject({ results: [], error });
});
