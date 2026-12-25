import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { AssemblyAIService } from "./assembly-ai-service";

type Answer = (init: RequestInit) => Response | Promise<Response>;

const LOGGED_FAILURE = {
  method: "error",
  messageStartsWith: "AssemblyAI transcription error:",
} as const;
const LIMIT = { maxDurationSeconds: 60 };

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
const endlessBody: Answer = ({ signal }) =>
  new Response(
    new ReadableStream({
      start: (body) =>
        signal?.addEventListener("abort", () => body.error(signal.reason)),
    }),
  );
const transcribe = (
  options: { requestTimeoutMs?: number; signal?: AbortSignal } = {},
) =>
  runBoundaryEffect(
    new AssemblyAIService({
      apiKey: "test",
      requestTimeoutMs: options.requestTimeoutMs,
    }).transcribeAudioBuffer(Buffer.from("audio"), LIMIT),
    { signal: options.signal },
  );

afterEach(() => vi.unstubAllGlobals());

it("waits for a long transcription until its caller stops", async () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const requests = serve(() =>
    json({ upload_url: "https://cdn.test/1", id: "t1", status: "processing" }),
  );
  const caller = new AbortController();
  const outcome = vi.fn();
  void transcribe({ signal: caller.signal }).catch(({ name }) => outcome(name));

  // One hour, which is six times the limit of one request.
  await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
  expect(outcome).not.toHaveBeenCalled();
  expect(requests.length).toBeGreaterThan(1_000);

  const requestsBeforeStop = requests.length;
  caller.abort();
  await vi.advanceTimersByTimeAsync(60 * 1000);
  expect(outcome).toHaveBeenCalledWith("RequestCancelledError");
  expect(requests).toHaveLength(requestsBeforeStop);
});

it("ends an open request when its caller stops", async () => {
  const caller = new AbortController();
  const requests = serve(() => (init) => {
    queueMicrotask(() => caller.abort());
    return endlessBody(init);
  });

  await expect(transcribe({ signal: caller.signal })).rejects.toThrow(
    "Request cancelled",
  );
  expect(requests).toHaveLength(1);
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
        expect(transcribe({ requestTimeoutMs: 50 })).rejects.toMatchObject({
          name: "TimeoutError",
        }),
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

it("gives the status of a refused request", async () => {
  serve(() => () => new Response("", { status: 503 }));
  await withExpectedConsoleCalls({
    expectations: [LOGGED_FAILURE],
    run: () => expect(transcribe()).rejects.toThrow("HTTP Error: 503"),
  });
});

it("does not open an address", async () => {
  const requests = serve(() => () => new Response("", { status: 503 }));
  await withExpectedConsoleCalls({
    expectations: [LOGGED_FAILURE],
    run: () =>
      expect(
        runBoundaryEffect(
          new AssemblyAIService({ apiKey: "test" }).transcribeAudioFile(
            "file:///etc/hosts",
            LIMIT,
          ),
        ),
      ).rejects.toThrow("HTTP Error: 503"),
  });
  expect(requests).toEqual(["POST /v2/transcript"]);
});
