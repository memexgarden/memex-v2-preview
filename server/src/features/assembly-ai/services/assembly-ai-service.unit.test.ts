import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { AssemblyAIService } from "./assembly-ai-service";

type Answer = (init: RequestInit) => Response | Promise<Response>;

const LOGGED_FAILURE = {
  method: "error",
  messageStartsWith: "AssemblyAI transcription error:",
} as const;
const LIMIT = { maxDurationSeconds: 60 };

/** Answers each request to AssemblyAI by its method and path. */
function serve(answer: (request: string) => Answer) {
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const request = `${init.method ?? "GET"} ${new URL(url).pathname}`;
    requests.push(request);
    return answer(request)(init);
  });
  return requests;
}

const json = (body: unknown) => () => Response.json(body);
/** Sends the headers of an answer and never its body. */
const endlessBody: Answer = ({ signal }) =>
  new Response(
    new ReadableStream({
      start: (body) =>
        signal?.addEventListener("abort", () => body.error(signal.reason)),
    }),
  );
const transcribe = (requestTimeoutMs?: number) =>
  new AssemblyAIService({
    apiKey: "test",
    requestTimeoutMs,
  }).transcribeAudioBuffer(Buffer.from("audio"), LIMIT);

afterEach(() => vi.unstubAllGlobals());

it("waits for a long transcription", async () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  let polls = 0;
  const requests = serve((request) => {
    if (request === "POST /v2/upload") {
      return json({ upload_url: "https://cdn.assemblyai.com/upload/1" });
    }
    if (request === "POST /v2/transcript") {
      return json({ id: "t1", status: "queued" });
    }
    polls += 1;
    return json(
      polls <= 1_200
        ? { id: "t1", status: "processing" }
        : {
            id: "t1",
            status: "completed",
            words: [
              { text: "Hello", start: 0, end: 500 },
              { text: "there", start: 61_000, end: 62_000 },
            ],
          },
    );
  });

  const result = transcribe();
  // One hour, which is six times the limit of one request.
  await vi.advanceTimersByTimeAsync(60 * 60 * 1000);

  expect(await result).toEqual({
    transcript: [
      { offset: "00:00", text: "Hello", duration: 0.5 },
      { offset: "01:01", text: "there", duration: 1 },
    ],
    transcriptText: "Hello there",
  });
  expect(requests).toHaveLength(2 + 1_201);
});

it.each(["POST /v2/upload", "POST /v2/transcript", "GET /v2/transcript/t1"])(
  "ends when the answer to %s does not end",
  async (stalled) => {
    serve((request) =>
      request === stalled
        ? endlessBody
        : json({ upload_url: "https://cdn.test/1", id: "t1" }),
    );
    await withExpectedConsoleCalls({
      expectations: [LOGGED_FAILURE],
      run: () =>
        expect(transcribe(50)).rejects.toMatchObject({ name: "TimeoutError" }),
    });
  },
  5_000,
);

it("gives the error of a failed transcription", async () => {
  serve(() =>
    json({ upload_url: "u", id: "t1", status: "error", error: "No speech" }),
  );
  await withExpectedConsoleCalls({
    expectations: [LOGGED_FAILURE],
    run: async () => {
      await expect(transcribe()).rejects.toThrow(
        "Transcription failed: No speech",
      );
    },
  });
});

it("gives the message of a refused request", async () => {
  serve(() => () => Response.json({ error: "Bad key" }, { status: 401 }));
  await withExpectedConsoleCalls({
    expectations: [LOGGED_FAILURE],
    run: () => expect(transcribe()).rejects.toThrow("Bad key"),
  });
});

it("sends an address to AssemblyAI without opening it", async () => {
  const bodies: unknown[] = [];
  const requests = serve(() => ({ body }) => {
    if (body) bodies.push(JSON.parse(String(body)));
    return Response.json({ id: "t1", status: "completed", words: [] });
  });
  const url = "file:///etc/hosts";
  await new AssemblyAIService({ apiKey: "test" }).transcribeAudioFile(
    url,
    LIMIT,
  );
  expect(requests).toEqual(["POST /v2/transcript", "GET /v2/transcript/t1"]);
  expect(bodies).toEqual([
    {
      audio_url: url,
      audio_end_at: 60_000,
      punctuate: true,
      format_text: true,
      speaker_labels: false,
    },
  ]);
});
