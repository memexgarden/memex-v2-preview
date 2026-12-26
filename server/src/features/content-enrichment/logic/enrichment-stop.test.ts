import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { Effect } from "effect";
import { describe, expect, it, onTestFinished } from "vitest";
import { ProviderRuntimeService } from "@app/common/features/ai-runtime/services/provider-runtime-service";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { createTestBackend } from "../../core/tests/api";
import { ZERO_USAGE } from "../../core/tests/test-open-router-responses";
import { TestOpenRouterService } from "../../core/tests/test-open-router-service";
import { createTestBackendServices } from "../../core/tests/test-services";
import { attempt } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { identifyTranscriptSpeakerIds } from "../handlers/video-enrichment-operations";
import { ContentSummaryLogic } from "./content-summary-logic";
import { loadTweetVideoTranscriptFixture } from "../../twitter/testing/fixtures";
import { loadYoutubeChannelAboutFixture } from "../../youtube/testing/fixtures";
import { createEnrichment, type SavedContent } from "./test-paid-enrichment";
import { savedContent } from "./test-saved-content";

const userId = "user-1";

/** Never answers. A stop ends it through its signal, as a provider request. */
const waitForStop = (signal?: AbortSignal) =>
  new Promise<never>((_resolve, reject) => {
    const end = () => reject(signal?.reason);
    if (signal?.aborted) end();
    signal?.addEventListener("abort", end);
  });

type PaidRequest = "image" | "transcript" | "speakers" | "summary";

/** The paid providers. The first request of one kind stops the enrichment. */
function createStoppedProviders(stoppedKind: PaidRequest) {
  const stop = new AbortController();
  const requests: { kind: PaidRequest; signal?: AbortSignal }[] = [];
  const answer = async <A>(
    kind: PaidRequest,
    signal: AbortSignal | undefined,
    value: A,
  ): Promise<A> => {
    requests.push({ kind, signal });
    if (kind !== stoppedKind) return value;
    stop.abort();
    return waitForStop(signal);
  };
  const openRouter = new TestOpenRouterService();
  openRouter.setMockResponse("chat", ({ messages, signal }) => {
    const isImage = typeof messages.at(-1)?.content !== "string";
    return answer(isImage ? "image" : "summary", signal, {
      content: "An answer",
      usage: ZERO_USAGE,
    });
  });
  const { transcriptionResponse } = loadTweetVideoTranscriptFixture();
  const transcribeMediaUrl = () =>
    attempt((signal) => answer("transcript", signal, transcriptionResponse));
  const defaults = createTestBackendServices();
  const services: NonNullable<SavedContent["services"]> = {
    openRouter,
    mediaTranscription: Object.assign(defaults.mediaTranscription, {
      transcribeMediaUrl,
    }),
    xaiSpeechToText: Object.assign(defaults.xaiSpeechToText, {
      transcribeMediaUrl,
    }),
  };
  if (stoppedKind === "speakers") {
    services.providerRuntime = Object.assign(new ProviderRuntimeService({}), {
      listConnectionsForUser: async () => [],
      // A task that has started ends when its caller leaves the events.
      executeTaskForUser: async () => {
        const left = new AbortController();
        return {
          [Symbol.asyncIterator]: () => ({
            next: () => answer("speakers", left.signal, undefined as never),
            return: async () => {
              left.abort();
              return { done: true as const, value: undefined };
            },
          }),
        };
      },
    });
  }
  return { stop, requests, services };
}

/** An image that a reader uploaded, so it has no address of its source. */
async function uploadedImage(): Promise<SavedContent> {
  const { images } = createTestBackendServices();
  return {
    type: "image",
    metadata: {},
    services: {
      images: Object.assign(images, {
        tryFetchTransformedImageAsset: () =>
          Effect.succeed({
            ok: true as const,
            bytesBase64: "",
            mimeType: "image/jpeg",
          }),
      }),
    },
  };
}

/** An X profile that no other test saves. */
async function twitterProfile(): Promise<SavedContent> {
  const original_url = "https://images.example.com/avatar.jpg";
  return {
    type: "twitterProfile",
    metadata: {
      author_handle: `author_${randomUUID().slice(0, 8)}`,
      media: [{ type: "avatar", original_url }],
    },
  };
}

const contents = { ...savedContent, twitterProfile, uploadedImage };

describe("a stop of the enrichment", () => {
  it.each([
    ["image", "facebook"],
    ["image", "image"],
    ["image", "uploadedImage"],
    ["image", "instagram"],
    ["image", "instagramProfile"],
    ["image", "linkedInImage"],
    ["image", "reddit"],
    ["image", "subreddit"],
    ["image", "tiktok"],
    ["image", "twitter"],
    ["image", "twitterProfile"],
    ["image", "youtube"],
    ["transcript", "facebook"],
    ["transcript", "linkedInVideo"],
    ["transcript", "reddit"],
    ["transcript", "tiktok"],
    ["transcript", "twitter"],
    ["speakers", "facebook"],
    ["speakers", "reddit"],
    ["speakers", "twitter"],
    ["summary", "facebook"],
    ["summary", "reddit"],
    ["summary", "tiktok"],
    ["summary", "twitter"],
    ["summary", "youtube"],
  ] as const)(
    "ends the open %s request of %s",
    async (kind, content) => {
      const backend = await createTestBackend();
      onTestFinished(() => backend.close());
      pointBackendCodeAtNamespace(backend);
      const { stop, requests, services } = createStoppedProviders(kind);
      const saved = await contents[content]();
      const item = await createEnrichment({
        backend,
        saved: { ...saved, services: { ...saved.services, ...services } },
        faults: {},
      });

      expect(await item.enrich({ signal: stop.signal })).toMatchObject({
        status: "rejected",
        reason: { name: "RequestCancelledError" },
      });

      const open = requests.filter((request) => request.kind === kind);
      expect(open.length).toBeGreaterThan(0);
      expect(open.every(({ signal }) => signal?.aborted)).toBe(true);
      if (kind !== "image") expect(requests.at(-1)?.kind).toBe(kind);
      expect(item.reports()).toEqual([]);
    },
    60_000,
  );
});

type SourceRequest = <A>(lateAnswer: A, signal?: AbortSignal) => Promise<A>;

/** Content whose source answers after the stop of its enrichment. */
const lateSources: Record<
  string,
  (request: SourceRequest) => Promise<SavedContent>
> = {
  async book(request) {
    const { books } = createTestBackendServices();
    const metadata = { title: "A book", authors: ["An author"] };
    return {
      type: "book",
      metadata,
      services: {
        books: Object.assign(books, {
          searchOpenLibrary: () => attempt((signal) => request([], signal)),
        }),
      },
    };
  },
  async rumble(request) {
    const saved = await savedContent.rumble();
    const { rumble } = saved.services!;
    return {
      ...saved,
      services: {
        rumble: {
          ...rumble!,
          fetchChannel: (url) =>
            rumble!
              .fetchChannel(url)
              .pipe(
                Effect.flatMap((channel) =>
                  attempt((signal) => request(channel, signal)),
                ),
              ),
        },
      },
    };
  },
  async youtubeChannel(request) {
    const { channelInfo } = loadYoutubeChannelAboutFixture();
    return {
      type: "youtubeChannel",
      metadata: {},
      services: {
        youtubeChannels: {
          fetchChannelInfo: () =>
            attempt((signal) => request(channelInfo, signal)),
        },
      },
    };
  },
};

it.each(Object.keys(lateSources))(
  "ignores the late answer to a stopped %s",
  async (content) => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const stop = new AbortController();
    const signals: (AbortSignal | undefined)[] = [];
    const answers: (() => void)[] = [];
    const saved = await lateSources[content]!((lateAnswer, signal) => {
      signals.push(signal);
      stop.abort();
      return new Promise((resolve) => {
        answers.push(() => resolve(lateAnswer));
      });
    });
    const item = await createEnrichment({ backend, saved, faults: {} });
    const before = await item.readRow();

    expect(await item.enrich({ signal: stop.signal })).toMatchObject({
      status: "rejected",
      reason: { name: "RequestCancelledError" },
    });
    expect(answers).toHaveLength(1);
    answers[0]!();
    // Long enough for the writes that an enricher without a stop would do.
    await setTimeout(2_000);

    expect(signals[0]?.aborted).toBe(true);
    expect(await item.readRow()).toEqual(before);
    expect(item.reports()).toEqual([]);
  },
  60_000,
);

/** A user with a connected provider, whose task runs until the stop. */
function createStoppedTask() {
  const stop = new AbortController();
  let tasks = 0;
  const executeProviderRuntimeTask = async ({
    signal,
  }: {
    signal?: AbortSignal;
  }) => {
    tasks += 1;
    stop.abort();
    return waitForStop(signal);
  };
  const errors: unknown[] = [];
  const services = createTestBackendServices();
  const log = () => {};
  return {
    stop,
    errors,
    taskCount: () => tasks,
    executeProviderRuntimeTask,
    services: {
      ...services,
      logger: { debug: log, info: log, warn: log, error: log },
      backendSentry: {
        ...services.backendSentry,
        captureException: (error: unknown) => {
          errors.push(error);
        },
      },
    },
  };
}

it("does not ask another provider for a stopped summary", async () => {
  const task = createStoppedTask();
  let fallbacks = 0;
  const openRouter = new TestOpenRouterService();
  openRouter.setMockResponse("chat", () => {
    fallbacks += 1;
    return { content: "A summary", usage: ZERO_USAGE };
  });
  const providerRuntime = new ProviderRuntimeService({});
  providerRuntime.listConnectionsForUser = async () =>
    [{ provider: "codex", status: "connected" }] as Awaited<
      ReturnType<ProviderRuntimeService["listConnectionsForUser"]>
    >;
  const logic = new ContentSummaryLogic({
    ...({} as ConstructorParameters<typeof ContentSummaryLogic>[0]),
    services: { ...task.services, openRouter, providerRuntime },
    executeProviderRuntimeTask: task.executeProviderRuntimeTask,
  });

  await expect(
    runBoundaryEffect(
      logic.summarizeForIndexing({
        text: "The text of a page",
        userId,
        onError: (error) => {
          task.errors.push(error);
        },
      }),
      { signal: task.stop.signal },
    ),
  ).rejects.toThrow("Request cancelled");

  expect(task.taskCount()).toBe(1);
  expect(fallbacks).toBe(0);
  expect(task.errors).toEqual([]);
});

it("does not ask a second time for stopped speaker names", async () => {
  const task = createStoppedTask();

  await expect(
    identifyTranscriptSpeakerIds({
      deps: {
        aiRuntimeWorkflow: {
          executeProviderRuntimeTask: task.executeProviderRuntimeTask,
        },
        contentEnrichmentTiming: {
          speakerIdentification: false,
          transcription: false,
        },
        userId,
        services: {
          ...task.services,
          openRouter: new TestOpenRouterService(),
          providerRuntime: undefined,
        },
      },
      context: { contentType: "youtube", title: "An interview" },
      transcript: {
        en: [{ offset: "0:00", duration: 5, text: "Hello", speakerId: "1" }],
      },
      signal: task.stop.signal,
    }),
  ).rejects.toThrow("Request cancelled");

  expect(task.taskCount()).toBe(1);
  expect(task.errors).toEqual([]);
});
