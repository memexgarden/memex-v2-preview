// The transcript is the captured Groq transcription of tweet
// 2033205282717741395. The model answers are scripted, because no answer of
// the summary or chapter model was captured.
import transcription from "../../twitter/testing/tweet-2033205282717741395.groq-transcription.json";
import type { TwitterVideoTranscriptGroup } from "@app/common/features/core/utils/social-media/twitter-video-transcripts";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { Effect } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { TwitterBotChapterReplyLogic } from "./twitter-bot-chapter-reply-logic";
import { TwitterBotSummaryReplyLogic } from "./twitter-bot-summary-reply-logic";

type SummaryDeps = ConstructorParameters<typeof TwitterBotSummaryReplyLogic>[0];
type OpenRouter = SummaryDeps["openRouter"];
type ChatRequest = Parameters<OpenRouter["chat"]>[0];

const billingContext = { userId: "user-1" } as never;
const groups: TwitterVideoTranscriptGroup[] = [
  {
    language: "EN_us",
    videoIndex: 0,
    segments: transcription.segments.map((segment) => ({
      text: segment.text,
      offset: segment.start,
      duration: segment.end - segment.start,
    })) as TwitterVideoTranscriptGroup["segments"],
  },
];

const candidate = (
  text: string,
  signalTags: string[],
  sources: number[],
  reason = "why  it matters",
) => ({
  text,
  signal_tags: signalTags,
  sources,
  evidence_fragments: [
    { text: "first quote", sources: [sources[0]] },
    { text: "second quote", sources: [sources[0]] },
  ],
  interestingness_reason: reason,
});

function createOpenRouter(answer: (request: ChatRequest) => string) {
  const requests: ChatRequest[] = [];
  const openRouter = {
    chat: async (request: ChatRequest) => {
      requests.push(request);
      return { content: answer(request) };
    },
  } as unknown as OpenRouter;
  return { openRouter, requests };
}

const systemText = (request: ChatRequest) =>
  String(request.messages[0]?.content);
const userText = (request: ChatRequest) => String(request.messages[1]?.content);

function createSummaryLogic(answer: (request: ChatRequest) => string) {
  const { openRouter, requests } = createOpenRouter(answer);
  const translations: unknown[] = [];
  const logic = new TwitterBotSummaryReplyLogic({
    openRouter,
    backendSentry: { captureException: () => undefined },
    logTiming: false,
    translateReplies: (input) =>
      Effect.sync(() => {
        translations.push({
          outputLanguage: input.outputLanguage,
          sourceLanguage: input.sourceLanguage,
        });
        return input.replies;
      }),
  });
  return { logic, requests, translations };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: 1_700_000_000_000 });
});

afterEach(() => {
  vi.useRealTimers();
});

const consolidationWarnings = (failures: number) => [
  {
    method: "warn" as const,
    messageIncludes: "Structured video summary consolidation failed",
    minCalls: failures,
    maxCalls: failures,
  },
  {
    method: "warn" as const,
    messageIncludes: "Falling back to deterministic structured video summary",
    minCalls: 1,
    maxCalls: 1,
  },
];

const isExtraction = (request: ChatRequest) =>
  systemText(request).startsWith("Extract");
const isConsolidation = (request: ChatRequest) =>
  systemText(request).startsWith("Consolidate");

it("builds a summary from candidate windows and one consolidation", async () => {
  const { logic, requests, translations } = createSummaryLogic((request) =>
    isExtraction(request)
      ? "```json\n" +
        // The trailing comma makes the answer need a repair.
        JSON.stringify({
          candidates: [candidate("A point", ["novel"], [12, 3]), { text: "" }],
        }).replace(/\}$/, ",}") +
        "\n```"
      : JSON.stringify({
          overview: "An overview.",
          interesting_points: [candidate("Sharp", ["spicy"], [300, 5, 60])],
          practical_takeaways: [candidate("Do it", ["practical"], [30])],
          supporting_context: [candidate("Frame", ["context"], [90])],
        }),
  );

  const result = await runBoundaryEffect(
    logic.execute({
      groups,
      billingContext,
      footer: "footer",
      outputLanguage: " German ",
      sourceTweetAuthorName: "An  author",
      sourceTweetText: "Some\n text",
    }),
  );

  expect(result.generatedSummaryData).toBe(true);
  expect(result.replies).toMatchInlineSnapshot(`
    [
      "Summary by Memex, the bookmarking tool for humans and agents:

    An overview.

    💥 Interesting Ideas

    → Sharp [00:05] [05:00]

    🛠 Practical Takeaways

    → Do it [00:30]

    🧩 More Context

    → Frame [01:30]

    footer",
    ]
  `);
  expect(translations).toEqual([
    { outputLanguage: "German", sourceLanguage: "en-us" },
  ]);
  expect(
    requests.filter(isExtraction).map((request) => {
      const lines = userText(request).split("\n");
      return [lines[4], lines[7]?.slice(0, 40), lines.length];
    }),
  ).toMatchInlineSnapshot(`
    [
      [
        "Transcript window 1 of 4:",
        "[0] TikTok is training you to leave the ",
        8,
      ],
      [
        "Transcript window 2 of 4:",
        "[119] and the feed destroys that. Let's ",
        8,
      ],
      [
        "Transcript window 3 of 4:",
        "[230] And I really refuted that idea my ",
        8,
      ],
      [
        "Transcript window 4 of 4:",
        "[335] Discernment is literally being tra",
        8,
      ],
    ]
  `);
  expect(requests.filter(isConsolidation).map(userText)).toMatchInlineSnapshot(`
    [
      "Replied-to tweet display name: An author
    Replied-to tweet content: Some text
    Attached media: 1 attached video

    Extracted candidates:

    [{"text":"A point","signal_tags":["novel"],"sources":[3,12],"evidence_fragments":[{"text":"first quote","sources":[12]}]},{"text":"A point","signal_tags":["novel"],"sources":[3,12],"evidence_fragments":[{"text":"first quote","sources":[12]}]},{"text":"A point","signal_tags":["novel"],"sources":[3,12],"evidence_fragments":[{"text":"first quote","sources":[12]}]},{"text":"A point","signal_tags":["novel"],"sources":[3,12],"evidence_fragments":[{"text":"first quote","sources":[12]}]}]",
    ]
  `);
  expect(requests.map((request) => request.model)).toEqual(
    requests.map(() => requests[0]?.model),
  );
  expect(requests[0]?.model).toMatchInlineSnapshot(`
    {
      "fallback": "qwen/qwen3.6-35b-a3b",
      "primary": "qwen/qwen3.5-flash-02-23",
    }
  `);
});

it("uses the chapter markers of the post as the transcript windows", async () => {
  const { logic, requests } = createSummaryLogic((request) =>
    isExtraction(request)
      ? JSON.stringify({ candidates: [candidate("P", ["metric"], [1])] })
      : JSON.stringify({
          overview: "O.",
          interesting_points: [candidate("P", ["metric"], [1])],
        }),
  );

  await runBoundaryEffect(
    logic.execute({
      groups,
      billingContext,
      footer: "",
      sourceTweetText:
        "Chapters\n- 02:00 The  middle\n0:00 Start\n1:75 broken\n00:05:00 The end\n5:00 Same time",
    }),
  );

  expect(
    requests.filter(isExtraction).map((request) => {
      const lines = userText(request).split("\n");
      return lines.slice(4).map((line) => line.slice(0, 44));
    }),
  ).toMatchInlineSnapshot(`
    [
      [
        "Transcript window 1 of 3:",
        "",
        "Video 1",
        "Topic guide: Start (00:00-02:00)",
        "[0] TikTok is training you to leave the peop",
        "[28] you are the prize if he wanted to he wo",
        "[60] Here's what actually happens in your br",
        "[99] real love requires exactly that capacit",
      ],
      [
        "Transcript window 2 of 3:",
        "",
        "Video 1",
        "Topic guide: The middle (02:00-05:00)",
        "[125] friend. You're stressed, you're tired,",
        "[153] That's all it takes for the system to ",
        "[193] you say this is how i see and this is ",
        "[221] You can have your ambitions, have your",
        "[250] Not in the way that my family meant it",
        "[279] I think now the way that so many of us",
      ],
      [
        "Transcript window 3 of 3:",
        "",
        "Video 1",
        "Topic guide: The end (05:00)",
        "[303] And content about repair, about mutual",
        "[329] And the audience is invisible. It is e",
        "[369] the trap love is not something that yo",
      ],
    ]
  `);
});

it("falls back to a ranked summary when two consolidations cannot be parsed", async () => {
  const { logic, requests } = createSummaryLogic((request) =>
    isExtraction(request)
      ? JSON.stringify({
          candidates: [
            candidate("Weak point", [], [45]),
            candidate("Context only", ["context"], [50]),
            candidate("Use this tool!", ["practical", "example"], [40]),
            candidate("A secret.", ["insider"], [10, 20]),
          ],
        })
      : "no json",
  );

  const result = await withExpectedConsoleCalls({
    expectations: consolidationWarnings(2),
    run: () =>
      runBoundaryEffect(
        logic.execute({
          groups: [
            { ...groups[0]!, segments: groups[0]!.segments.slice(0, 5) },
          ],
          billingContext,
          footer: "footer",
          summaryHeader: " Header ",
        }),
      ),
  });

  expect(requests.filter(isConsolidation)).toHaveLength(2);
  expect(result.summaryData?.generated_at).toBe(1_700_000_000_000);
  expect(result.replies).toMatchInlineSnapshot(`
    [
      "Header

    The video surfaces several high-signal ideas from the transcript. The strongest themes are: A secret; Use this tool; Context only. The most important points are organized below with timestamps so the source moments are easy to inspect.

    💥 Interesting Ideas

    → A secret. [00:10]

    🛠 Practical Takeaways

    → Use this tool! [00:40]

    🧩 More Context

    → Weak point [00:45]

    → Context only [00:50]

    footer",
    ]
  `);
});

it("does not repeat a consolidation that timed out", async () => {
  const { logic, requests } = createSummaryLogic((request) => {
    if (isExtraction(request)) {
      return JSON.stringify({ candidates: [candidate("P", ["novel"], [1])] });
    }
    throw new Error("Request TIMED OUT");
  });

  const result = await withExpectedConsoleCalls({
    expectations: consolidationWarnings(1),
    run: () =>
      runBoundaryEffect(logic.execute({ groups, billingContext, footer: "" })),
  });

  expect(requests.filter(isConsolidation)).toHaveLength(1);
  expect(result.generatedSummaryData).toBe(true);
});

it.each([
  {
    name: "repaired JSON",
    answer: `{"summary": "All  good", "keyPoints": [{"text": "One", "sources": [130, 0, 0]}, {"text": "Two", "sources": [5]},]`,
    attempts: 1,
    document:
      "All good\n\n💬 Key Takeaways\n\n→ One [00:00] [02:10]\n\n→ Two [00:05]",
  },
  {
    name: "loose JSON",
    answer: `{"summary": "He said "hi"", "keyPoints": [{"text": "One", "sources": [130, x]}, {"sources": [1]}]: }`,
    attempts: 1,
    document: 'He said "hi"\n\n💬 Key Takeaways\n\n→ One [02:10]',
  },
  {
    name: "no JSON",
    answer: "nothing",
    attempts: 2,
    document: "I couldn't format that summary right now.",
  },
])(
  "writes the short summary from $name when no candidate can be read",
  async ({ answer, attempts, document }) => {
    const { logic, requests } = createSummaryLogic((request) =>
      isExtraction(request) ? "nothing" : answer,
    );

    const result = await withExpectedConsoleCalls({
      expectations: [
        { method: "warn", messageIncludes: "summary failed", minCalls: 1 },
      ],
      run: () =>
        runBoundaryEffect(
          logic.execute({ groups, billingContext, footer: "f" }),
        ),
    });

    expect(result.generatedSummaryData).toBe(false);
    expect(result.summaryData).toBeUndefined();
    expect(result.replies).toEqual([
      `Summary by Memex, the bookmarking tool for humans and agents:\n\n${document}\n\nf`,
    ]);
    const shortRequests = requests.filter((request) => !isExtraction(request));
    expect(shortRequests).toHaveLength(attempts);
    expect(userText(shortRequests[0]!)).toContain(
      "Transcript:\n\nVideo 1\n[0] TikTok is training you",
    );
  },
);

it("splits a stored summary that is over the length of one reply", async () => {
  const { logic, requests } = createSummaryLogic(() => "");
  const result = await runBoundaryEffect(
    logic.execute({
      groups,
      billingContext,
      footer: "footer",
      existingSummaryData: {
        version: 1,
        generated_at: 1,
        source_language: "en",
        overview: "O",
        interesting_points: Array.from({ length: 30 }, (_, index) =>
          candidate(
            `${index} ${"word ".repeat(250)}`,
            ["novel"],
            [index * 130],
          ),
        ),
        practical_takeaways: [],
        supporting_context: [],
      } as never,
    }),
  );

  expect(requests).toEqual([]);
  expect(result.generatedSummaryData).toBe(false);
  expect(result.replies.map((reply) => reply.length)).toMatchInlineSnapshot(`
    [
      19999,
      17977,
    ]
  `);
  expect(result.replies.at(-1)?.endsWith("footer")).toBe(true);
});

const chapter = (start: number, title: string, summary = `${title}.`) => ({
  start,
  end: null,
  title,
  summary,
  sources: [start],
  boundary_reason: "new  topic",
});

it("builds chapters from overlapping windows and one consolidation", async () => {
  // Three copies of the captured transcript make a video that is long enough
  // for more than one analysis window.
  const longGroup = {
    ...groups[0]!,
    segments: [0, 400, 800].flatMap((shift) =>
      groups[0]!.segments.map((segment) => ({
        ...segment,
        offset: Number(segment.offset) + shift,
      })),
    ),
  } as TwitterVideoTranscriptGroup;
  const { openRouter, requests } = createOpenRouter((request) =>
    isExtraction(request)
      ? JSON.stringify({ candidates: [chapter(5, "Local"), { title: "x" }] })
      : JSON.stringify({
          chapters: [chapter(3700, "Late"), chapter(5, "First")],
        }),
  );
  const logic = createChapterLogic(openRouter);

  const result = await runBoundaryEffect(
    logic.execute({
      groups: [longGroup],
      billingContext,
      footer: "footer",
      outputLanguage: "German",
      chapterHeader: "Chapters:",
      sourceTweetText: "Post",
    }),
  );

  expect(result).toMatchInlineSnapshot(`
    {
      "chapterData": {
        "chapters": [
          {
            "end": null,
            "sources": [
              5,
            ],
            "start": 5,
            "summary": "First.",
            "title": "First",
          },
          {
            "end": null,
            "sources": [
              3700,
            ],
            "start": 3700,
            "summary": "Late.",
            "title": "Late",
          },
        ],
        "generated_at": 1700000000000,
        "language": "german",
        "source_language": "en-us",
        "version": 1,
      },
      "generatedChapterData": true,
      "replies": [
        "Chapters:

    [00:05] First
    First.

    [01:01:40] Late
    Late.

    footer",
      ],
    }
  `);
  expect(
    requests.filter(isExtraction).map((request) => {
      const lines = userText(request).split("\n");
      return [
        ...lines.slice(4, 10).map((line) => line.slice(0, 60)),
        lines.length,
      ];
    }),
  ).toMatchInlineSnapshot(`
    [
      [
        "Chapter analysis window 1 of 3:",
        "",
        "Video 1",
        "Core interval: 0-519",
        "Analysis interval with overlap: 0-609",
        "[0] TikTok is training you to leave the people who love you.",
        28,
      ],
      [
        "Chapter analysis window 2 of 3:",
        "",
        "Video 1",
        "Core interval: 519-1017",
        "Analysis interval with overlap: 429-1107",
        "[436] and i'm not telling women to stay in abusive or toxic ",
        29,
      ],
      [
        "Chapter analysis window 3 of 3:",
        "",
        "Video 1",
        "Core interval: 1017-1191",
        "Analysis interval with overlap: 927-1191",
        "[932] you get into bed, and then you just reach for your pho",
        17,
      ],
    ]
  `);
  expect(requests.filter(isConsolidation).map(userText)).toMatchInlineSnapshot(`
    [
      "Replied-to tweet display name: Unknown
    Replied-to tweet content: Post
    Attached media: 1 attached video

    Local chapter candidates:

    [{"start":5,"end":null,"title":"Local","summary":"Local.","sources":[5],"boundary_reason":"new topic"},{"start":5,"end":null,"title":"Local","summary":"Local.","sources":[5],"boundary_reason":"new topic"},{"start":5,"end":null,"title":"Local","summary":"Local.","sources":[5],"boundary_reason":"new topic"}]",
    ]
  `);
});

it("consolidates each hour first when the chapter candidates are too large", async () => {
  const longText = "word ".repeat(100);
  const many = (from: number) =>
    Array.from({ length: 200 }, (_, index) =>
      chapter(from + index, `T${from + index}`, longText),
    );
  const { openRouter, requests } = createOpenRouter((request) => {
    if (isExtraction(request)) {
      return JSON.stringify({
        candidates: [...many(3600), ...many(0), chapter(7300, "Alone")],
      });
    }
    const scope = userText(request).match(/hour (\d)/)?.[1];
    return JSON.stringify({
      chapters: scope
        ? [chapter(Number(scope), `Hour ${scope}`)]
        : [chapter(9, "Final")],
    });
  });

  const result = await runBoundaryEffect(
    createChapterLogic(openRouter).execute({
      groups: [{ ...groups[0]!, segments: groups[0]!.segments.slice(0, 3) }],
      billingContext,
      footer: "",
      chapterHeader: "Chapters:",
    }),
  );

  const consolidations = requests.filter(isConsolidation);
  expect(consolidations.map((request) => userText(request).split("\n\n")[1]))
    .toMatchInlineSnapshot(`
    [
      "Consolidation scope: Intermediate per-hour consolidation for transcript hour 1. Keep only chapter candidates needed for the final global timeline.",
      "Consolidation scope: Intermediate per-hour consolidation for transcript hour 2. Keep only chapter candidates needed for the final global timeline.",
      "Local chapter candidates:",
    ]
  `);
  expect(
    userText(consolidations.at(-1)!).split("\n\n")[2],
  ).toMatchInlineSnapshot(
    `"[{"start":1,"end":null,"title":"Hour 1","summary":"Hour 1.","sources":[1],"boundary_reason":"Intermediate per-hour consolidation result"},{"start":2,"end":null,"title":"Hour 2","summary":"Hour 2.","sources":[2],"boundary_reason":"Intermediate per-hour consolidation result"},{"start":7300,"end":null,"title":"Alone","summary":"Alone.","sources":[7300],"boundary_reason":"new topic"}]"`,
  );
  expect(result.replies).toEqual(["Chapters:\n\n[00:09] Final\nFinal."]);
});

it("tries the chapters two times and then reports the last failure", async () => {
  const { openRouter, requests } = createOpenRouter(() => "nothing");

  await expect(
    runBoundaryEffect(
      createChapterLogic(openRouter).execute({
        groups: [{ ...groups[0]!, segments: groups[0]!.segments.slice(0, 3) }],
        billingContext,
        footer: "",
        chapterHeader: "Chapters:",
      }),
    ),
  ).rejects.toThrow("Failed to parse chapter candidates");
  expect(requests).toHaveLength(2);
});

function createChapterLogic(openRouter: OpenRouter) {
  return new TwitterBotChapterReplyLogic({ openRouter });
}
