import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import type { TwitterVideoTranscriptGroup } from "@app/common/features/core/utils/social-media/twitter-video-transcripts";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { TwitterBotTranslationError } from "../utils/twitter-bot-translation-error";
import { TwitterBotChapterReplyLogic } from "./twitter-bot-chapter-reply-logic";
import { TwitterBotSummaryReplyLogic } from "./twitter-bot-summary-reply-logic";
import { TwitterBotTranslationLogic } from "./twitter-bot-translation-logic";

type OpenRouter = ConstructorParameters<
  typeof TwitterBotTranslationLogic
>[0]["openRouter"];
type ChatRequest = Parameters<OpenRouter["chat"]>[0];

const billingContext = { userId: "user-1" } as never;

/** Each request stays open until it is aborted, except one that fails. */
function createOpenModel(failingRequest?: number) {
  const signals: AbortSignal[] = [];
  const openRouter = {
    chat: ({ signal }: ChatRequest) =>
      new Promise((_resolve, reject) => {
        signals.push(signal!);
        if (signals.length === failingRequest) {
          setTimeout(() => reject(new Error("model unavailable")), 5);
        }
        signal!.addEventListener("abort", () => reject(signal!.reason));
      }),
  } as unknown as OpenRouter;
  return {
    openRouter,
    signals,
    openRequests: () => signals.filter((signal) => !signal.aborted).length,
  };
}

function transcriptBlocks(count: number) {
  return {
    blockGroups: [
      {
        videoIndex: 0,
        blocks: Array.from({ length: count }, (_, index) => ({
          timestamp: `[00:${index}]`,
          text: `Block ${index}`,
        })),
      },
    ],
    outputLanguage: "German",
    billingContext,
  };
}

/** One long video. It needs more analysis windows than may run at one time. */
const longVideo: TwitterVideoTranscriptGroup[] = [
  {
    language: "en",
    videoIndex: 0,
    segments: Array.from({ length: 2_000 }, (_, index) => ({
      text: `Sentence ${index}.`,
      offset: index * 30,
      duration: 30,
    })) as TwitterVideoTranscriptGroup["segments"],
  },
];

it("stops the other block translations when one fails", async () => {
  const model = createOpenModel(3);
  const logic = new TwitterBotTranslationLogic(model);

  const error = await Effect.runPromise(
    Effect.flip(logic.translateTranscriptBlockGroups(transcriptBlocks(120))),
  );

  expect(error).toBeInstanceOf(TwitterBotTranslationError);
  expect(error.cause).toEqual(new Error("model unavailable"));
  expect(model.signals).toHaveLength(50);
  expect(model.openRequests()).toBe(1);
  expect(model.signals[2]!.aborted).toBe(false);
});

it("stops the other reply translations when one fails", async () => {
  const model = createOpenModel(2);
  const logic = new TwitterBotTranslationLogic(model);

  const error = await Effect.runPromise(
    Effect.flip(
      logic.translateReplies({
        replies: ["One", "Two", "Three"],
        outputLanguage: "German",
        billingContext,
      }),
    ),
  );

  expect(error).toBeInstanceOf(TwitterBotTranslationError);
  expect(model.signals.map((signal) => signal.aborted)).toEqual([
    true,
    false,
    true,
  ]);
});

it("stops every translation with its caller", async () => {
  const model = createOpenModel();
  const caller = new AbortController();
  const run = Effect.runPromise(
    new TwitterBotTranslationLogic(model).translateTranscriptBlockGroups(
      transcriptBlocks(120),
    ),
    { signal: caller.signal },
  );
  await expect.poll(() => model.signals.length).toBe(50);

  caller.abort();

  await expect(run).rejects.toThrow();
  expect(model.signals).toHaveLength(50);
  expect(model.openRequests()).toBe(0);
});

it("stops the chapter windows of a failed attempt before it tries again", async () => {
  const model = createOpenModel(1);
  const caller = new AbortController();
  const run = Effect.runPromise(
    new TwitterBotChapterReplyLogic(model).execute({
      groups: longVideo,
      billingContext,
      footer: "",
      chapterHeader: "Chapters:",
    }),
    { signal: caller.signal },
  );

  await expect.poll(() => model.signals.length).toBe(60);
  expect(model.signals.slice(1, 30).every((signal) => signal.aborted)).toBe(
    true,
  );

  caller.abort();
  await expect(run).rejects.toThrow();
  expect(model.signals).toHaveLength(60);
});

it("stops the summary windows and reports why it writes the short summary", async () => {
  const model = createOpenModel(1);
  const caller = new AbortController();
  const logic = new TwitterBotSummaryReplyLogic({
    openRouter: model.openRouter,
    backendSentry: { captureException: () => undefined },
    logTiming: false,
    translateReplies: (input) => Effect.succeed(input.replies),
  });

  await withExpectedConsoleCalls({
    expectations: [
      {
        method: "warn",
        messageIncludes: "the structured summary failed",
        minCalls: 1,
        maxCalls: 1,
      },
    ],
    run: async () => {
      const run = Effect.runPromise(
        logic.execute({ groups: longVideo, billingContext, footer: "" }),
        { signal: caller.signal },
      );
      await expect.poll(() => model.signals.length).toBe(31);
      expect(model.openRequests()).toBe(2);

      caller.abort();
      await expect(run).rejects.toThrow();
    },
  });
  expect(model.signals).toHaveLength(31);
});

it("posts the summary in its source language and reports the failed translation", async () => {
  const failure = new TwitterBotTranslationError("model unavailable");
  const reports: unknown[] = [];
  const logic = new TwitterBotSummaryReplyLogic({
    openRouter: createOpenModel().openRouter,
    backendSentry: {
      captureException: (...report) => void reports.push(report),
    },
    logTiming: false,
    translateReplies: () => Effect.fail(failure),
  });

  const result = await withExpectedConsoleCalls({
    expectations: [
      {
        method: "warn",
        messageIncludes: "without its translation",
        minCalls: 1,
        maxCalls: 1,
      },
    ],
    run: () =>
      Effect.runPromise(
        logic.execute({
          groups: longVideo,
          billingContext,
          footer: "footer",
          outputLanguage: "German",
          existingSummaryData: {
            version: 1,
            generated_at: 1,
            source_language: "en",
            overview: "The overview",
            interesting_points: [
              {
                text: "One point",
                signal_tags: ["novel"],
                sources: [1],
                evidence_fragments: [{ text: "quote", sources: [1] }],
              },
            ],
            practical_takeaways: [],
            supporting_context: [],
          } as never,
        }),
      ),
  });

  expect(result.replies.join("\n")).toContain("The overview");
  expect(reports).toEqual([
    [
      failure,
      {
        context: "twitter-bot:translate-summary",
        extras: { language: "German" },
      },
    ],
  ]);
});
