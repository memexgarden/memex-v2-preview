import { Effect } from "effect";
import { onTestFinished } from "vitest";
import type {
  CloudFunctionsServiceInterface,
  SearchResultEntity,
  SearchStreamEvent,
} from "@app/common/features/cloud-functions/services/types";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { mapSharedContentIdDeterministicSync } from "@app/common/features/core/utils/content/content-id-policy";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import youtubeVideoFixture from "@/features/testing/fixtures/content-types/youtube-video.json";
import steveJobsVideoFixture from "@/features/testing/fixtures/content-types/youtube-video-steve-jobs-boCM-3W6-Sk.json";
import {
  createRpcClient,
  createRpcServer,
  type RemoteClient,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { SearchBackgroundLogic } from "./search-background-logic";
import type { SearchBackgroundRemoteInterface } from "./types";

export const USER = { uid: "7d3cbb0c-6d39-4d38-97cb-4a3a5a0b1c11" };
export const TAG_ID = "4e3c57f8-0b52-4f3f-8d0c-0f3f2f0a9a01";
export const NOTE_ID = "c1f0b0de-8a55-4c0b-9e3e-5b8a4a5c7d02";
export const NAMED_ENTITY_ID = "0a4a1c55-2f7e-4a43-9a53-8d0f7a1f3e04";

const toEntity = (fixture: typeof youtubeVideoFixture): SearchResultEntity => ({
  id: mapSharedContentIdDeterministicSync({
    type: "youtube",
    externalId: fixture.videoId,
  }),
  type: "youtube",
  external_id: fixture.videoId,
  url: fixture.url,
  title: fixture.videoInfo.title,
  description: fixture.videoInfo.description,
  channel_id: fixture.videoInfo.channel_id,
  channel_title: fixture.videoInfo.channel_title,
  published_at: 0,
  created_at: 0,
  updated_at: 0,
});
export const [first, second] = [
  toEntity(youtubeVideoFixture),
  toEntity(steveJobsVideoFixture as unknown as typeof youtubeVideoFixture),
];
export const note = {
  id: NOTE_ID,
  type: "annotation",
  content: { type: "doc", content: [] },
  created_at: 0,
  updated_at: 0,
} as unknown as ContentEntity;

type Call = { name: string; args: unknown[] };
type Answer = unknown | ((...args: never[]) => unknown);

const answerWith = async (
  answers: Record<string, Answer>,
  name: string,
  args: unknown[],
) => {
  const answer = answers[name];
  return typeof answer === "function"
    ? (answer as (...params: unknown[]) => unknown)(...args)
    : answer;
};

/** The search background module behind a real RPC transport. Only the outside services and the database are fakes. */
export async function createSearchBackgroundHarness(options?: {
  user?: { uid: string } | null;
  functions?: Record<string, Answer>;
  storage?: Record<string, Answer>;
  stream?: (signal: AbortSignal) => AsyncIterable<SearchStreamEvent>;
  coverageRanking?: () => Promise<boolean>;
  getCurrentUser?: () => Promise<{ uid: string } | null>;
}) {
  const functionCalls: Call[] = [];
  const storageCalls: Call[] = [];
  const streamCalls: {
    name: string;
    input: Record<string, unknown> | undefined;
    options: { signal: AbortSignal; skipJwtCheck?: boolean };
  }[] = [];
  const cloudFunctions = {
    callFunction: (name: string, ...args: unknown[]) => {
      functionCalls.push({ name, args });
      return answerWith(options?.functions ?? {}, name, args);
    },
    streamJsonCall: async (
      name: string,
      input: Record<string, unknown> | undefined,
      callOptions: { signal: AbortSignal },
    ) => {
      streamCalls.push({ name, input, options: callOptions });
      return {
        data: Promise.resolve(undefined),
        stream:
          options?.stream?.(callOptions.signal) ??
          (async function* (): AsyncGenerator<SearchStreamEvent> {})(),
      };
    },
  } as unknown as CloudFunctionsServiceInterface;
  const fakeStorage = (module: string) =>
    new Proxy(
      {},
      {
        get:
          (_target, method) =>
          (...args: unknown[]) => {
            const name = `${module}.${String(method)}`;
            storageCalls.push({ name, args });
            const answer = () => answerWith(options?.storage ?? {}, name, args);
            return name === "views.listViews"
              ? Effect.promise(answer)
              : answer();
          },
      },
    );
  const user = options?.user === undefined ? USER : options.user;
  const deps = {
    services: {
      logger: new MemoryLoggerService(),
      cloudFunctions,
      auth: {
        getCurrentUser: options?.getCurrentUser ?? (async () => user),
        onAuthStateChanged: () => () => {},
      },
    },
    storage: {
      pageInteractions: fakeStorage("pageInteractions"),
      views: fakeStorage("views"),
    },
    getExperimentalCoverageRankingEnabled:
      options?.coverageRanking ?? (async () => false),
  } as unknown as ConstructorParameters<typeof SearchBackgroundLogic>[0];

  const logic = new SearchBackgroundLogic(deps);
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  const transport = new DirectRpcTransport();
  onTestFinished(createRpcServer(transport, { search: logic }));
  const client = createRpcClient<{
    search: RemoteClient<SearchBackgroundRemoteInterface>;
  }>(transport);
  return { logic, client, functionCalls, storageCalls, streamCalls };
}

export const collect = async <T>(events: AsyncIterable<T>): Promise<T[]> => {
  const collected: T[] = [];
  for await (const event of events) collected.push(event);
  return collected;
};

export const fromEvents = (events: SearchStreamEvent[]) =>
  async function* (): AsyncGenerator<SearchStreamEvent> {
    yield* events;
  };

export const resultsEvent = (
  extra?: Partial<Extract<SearchStreamEvent, { type: "results" }>>,
): SearchStreamEvent => ({
  type: "results",
  results: [first, second],
  meta: { offset: 0, limit: 20, returnedCount: 2 },
  ...extra,
});

export const compactTag = { id: TAG_ID, name: "talks" } as never;
export const chunkContext = (id: string, text: string) => ({
  matchedSourceContentId: id,
  chunks: [{ id, index: 0, type: "title" as const, text, metadata: {} }],
});
