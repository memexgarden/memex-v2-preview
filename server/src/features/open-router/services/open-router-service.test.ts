import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenRouterService } from "./open-router-service";
import { OpenRouterApiError, type OpenRouterChatOptions } from "../types";

// These tests check Memex's own request and stream handling. The frames have
// the shape of OpenRouter's API; the text in them has no meaning.

const CHAT_URL = "http://openrouter.test/chat";
const DECISIONS_URL = "http://openrouter.test/decisions";

const service = (apiKey = "key") =>
  new OpenRouterService({
    apiKey,
    chatCompletionsUrl: CHAT_URL,
    decisionsUrl: DECISIONS_URL,
    queryRewriteModel: "test/primary",
  });

const chatOptions = (
  overrides: Partial<OpenRouterChatOptions> = {},
): OpenRouterChatOptions => ({
  model: { primary: "test/model", fallback: "test/fallback" },
  messages: [{ role: "user", content: "question" }],
  ...overrides,
});

const billing = {
  billingScope: "content_entity_processing",
  processingJobId: "job",
} as const;

type FetchCall = { url: string; init: RequestInit; body: any };

function stubFetch(...replies: Array<Response | Error>) {
  const calls: FetchCall[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({
      url: String(url),
      init,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    });
    const reply = replies[calls.length - 1];
    if (!reply) throw new Error("Unexpected request");
    if (reply instanceof Error) throw reply;
    return reply;
  });
  return calls;
}

const completion = (content: string) =>
  Response.json({
    id: "gen-1",
    model: "test/served",
    choices: [{ message: { content } }],
    usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
  });

/** Sends the stream in parts of `size` bytes, so frames cross part borders. */
function streamResponse(text: string, size = 7) {
  const bytes = new TextEncoder().encode(text);
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < bytes.length; i += size)
          controller.enqueue(bytes.slice(i, i + size));
        controller.close();
      },
    }),
  );
}

async function collect(
  stream: AsyncGenerator<string, unknown, unknown>,
): Promise<{ parts: string[]; result: unknown }> {
  const parts: string[] = [];
  while (true) {
    const next = await stream.next();
    if (next.done) return { parts, result: next.value };
    parts.push(next.value);
  }
}

afterEach(() => vi.unstubAllGlobals());

describe("chat streams", () => {
  it("reads content from each frame shape and returns the usage with its generation", async () => {
    stubFetch(
      streamResponse(
        [
          ": OPENROUTER PROCESSING",
          'data: {"id":"gen-7","model":"test/served","choices":[{"delta":{"content":"é1"}}]}',
          'data: {"choices":[{"delta":{"content":[{"text":"2"},"3",{"content":"4"},{"type":"x"}]}}]}',
          "data: not json",
          'data: {"choices":[{"message":{"content":"5"}}]}',
          'data: {"choices":[{"delta":{"refusal":"6"}}]}',
          'data: {"choices":[],"usage":{"prompt_tokens":1,"completion_tokens":2,"total_tokens":3,"cost":0.5}}',
          "data: [DONE]",
          "",
        ].join("\n"),
      ),
    );
    const { parts, result } = await collect(
      service().streamChat(chatOptions()),
    );
    expect(parts).toEqual(["é1", "234", "5", "6"]);
    expect(result).toEqual({
      prompt_tokens: 1,
      completion_tokens: 2,
      total_tokens: 3,
      cost: 0.5,
      provider_generation_id: "gen-7",
      model_id: "test/served",
    });
  });

  it("fails on an error frame after the content before it", async () => {
    stubFetch(
      streamResponse(
        'data: {"choices":[{"delta":{"content":"a"}}]}\ndata: {"error":{"message":"upstream stopped"}}\n',
      ),
    );
    const stream = service().streamChat(chatOptions());
    expect((await stream.next()).value).toBe("a");
    await expect(stream.next()).rejects.toMatchObject({
      name: "OpenRouterApiError",
      message: "upstream stopped",
      status: 200,
    });
  });

  it.each([
    [
      "the caller leaves",
      'data: {"choices":[{"delta":{"content":"a"}}]}\n',
      async (stream: AsyncGenerator<string, unknown, unknown>) => {
        expect((await stream.next()).value).toBe("a");
        await stream.return(undefined);
      },
    ],
    [
      "a frame reports an error",
      'data: {"error":{"message":"upstream stopped"}}\n',
      async (stream: AsyncGenerator<string, unknown, unknown>) => {
        await expect(stream.next()).rejects.toThrow("upstream stopped");
      },
    ],
  ])("ends the answer of the provider when %s", async (_name, frame, read) => {
    const cancel = vi.fn();
    stubFetch(
      new Response(
        new ReadableStream<Uint8Array>({
          start: (controller) =>
            controller.enqueue(new TextEncoder().encode(frame)),
          cancel,
        }),
      ),
    );
    await read(service().streamChat(chatOptions()));
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("sends the caller's signal, headers and sampling options", async () => {
    const calls = stubFetch(streamResponse("data: [DONE]\n"));
    const { signal } = new AbortController();
    await collect(
      service().streamChat(
        chatOptions({
          signal,
          headers: { "X-Extra": "1" },
          provider: { only: ["a"] },
          temperature: 0,
          topP: 0.5,
          seed: 7,
          maxTokens: 9,
          responseFormat: { type: "json_object" },
        }),
      ),
    );
    expect(calls[0]?.url).toBe(CHAT_URL);
    expect(calls[0]?.init.signal).toBe(signal);
    expect(calls[0]?.init.headers).toMatchObject({
      Authorization: "Bearer key",
      "X-Extra": "1",
    });
    expect(calls[0]?.body).toEqual({
      model: "test/model",
      messages: [{ role: "user", content: "question" }],
      provider: { only: ["a"] },
      stream: true,
      reasoning: { effort: "none", exclude: true },
      temperature: 0,
      top_p: 0.5,
      seed: 7,
      max_tokens: 9,
      response_format: { type: "json_object" },
    });
  });

  it("needs an API key", async () => {
    stubFetch();
    await expect(service("").streamChat(chatOptions()).next()).rejects.toThrow(
      "OpenRouter API key is required",
    );
  });
});

describe("chat", () => {
  it.each([
    [{}, "test/model", { effort: "none", exclude: true }],
    [{}, "openai/gpt-oss-120b", { enabled: true, effort: "low" }],
    [
      { reasoningEffort: "high" },
      "openai/gpt-oss-120b",
      { enabled: true, effort: "high" },
    ],
    [{ reasoning: true }, "test/model", { enabled: true }],
    [
      { reasoning: true, reasoningEffort: "medium" },
      "test/model",
      { enabled: true, effort: "medium" },
    ],
  ] as const)(
    "asks for reasoning %o of %s as %o",
    async (options, primary, reasoning) => {
      const calls = stubFetch(completion("ok"));
      await Effect.runPromise(
        service().chat(
          chatOptions({ ...options, model: { primary, fallback: "x" } }),
        ),
      );
      expect(calls[0]?.body).toMatchObject({ stream: false, reasoning });
    },
  );

  it("returns the content, usage and generation", async () => {
    stubFetch(completion("answer"));
    await expect(
      Effect.runPromise(service().chat(chatOptions())),
    ).resolves.toEqual({
      content: "answer",
      usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
      providerGenerationId: "gen-1",
      modelId: "test/served",
    });
  });
});

describe("search rewrite", () => {
  const rewritten = completion('{"embeddingQuery":"terms"}');

  it("keeps the primary result", async () => {
    const calls = stubFetch(rewritten.clone());
    const result = await Effect.runPromise(
      service().rewriteSearchQuery("query", billing),
    );
    expect(result.embeddingQuery).toBe("terms");
    expect(result.fallback).toBeUndefined();
    expect(calls.map((call) => call.body.model)).toEqual(["test/primary"]);
  });

  it("asks the fallback model after a failed or malformed primary answer", async () => {
    for (const primary of [
      Response.json({ error: { message: "down" } }, { status: 500 }),
      completion("no object here"),
    ]) {
      const calls = stubFetch(primary, rewritten.clone());
      const result = await Effect.runPromise(
        service().rewriteSearchQuery("query", billing),
      );
      expect(result.embeddingQuery).toBe("terms");
      expect(result.fallback).toMatchObject({
        primaryModel: "test/primary",
        fallbackModel: "google/gemini-2.5-flash-lite",
      });
      expect(calls[1]?.body.model).toBe("google/gemini-2.5-flash-lite");
      expect(calls[1]?.body).not.toHaveProperty("response_format");
    }
  });

  it.each([401, 402, 403])(
    "does not ask the fallback model after HTTP %i",
    async (status) => {
      const calls = stubFetch(
        Response.json({ error: { message: "refused" } }, { status }),
      );
      await expect(
        Effect.runPromise(service().rewriteSearchQuery("query", billing)),
      ).rejects.toMatchObject({ message: "refused" });
      expect(calls).toHaveLength(1);
    },
  );

  it("does not ask again when the primary model is the fallback model", async () => {
    const calls = stubFetch(new Error("first"));
    const direct = new OpenRouterService({
      apiKey: "key",
      chatCompletionsUrl: CHAT_URL,
      queryRewriteModel: "google/gemini-2.5-flash-lite",
    });
    await expect(
      Effect.runPromise(direct.rewriteSearchQuery("query", billing)),
    ).rejects.toThrow(/^first$/);
    expect(calls).toHaveLength(1);
  });

  it("asks no model without an API key", async () => {
    const calls = stubFetch();
    await expect(
      Effect.runPromise(service("").rewriteSearchQuery("query", billing)),
    ).rejects.toThrow(/^OpenRouter API key is required/);
    expect(calls).toHaveLength(0);
  });

  it("reports both failures", async () => {
    stubFetch(new Error("first"), new Error("second"));
    await expect(
      Effect.runPromise(service().rewriteSearchQuery("query", billing)),
    ).rejects.toThrow(
      "Primary search rewrite (test/primary) failed (first); fallback (google/gemini-2.5-flash-lite) failed (second)",
    );
  });
});

describe("decisions", () => {
  const options = {
    model: "test/decider",
    state: "state",
    billingContext: billing,
    questions: { fits: { type: "noul", instructions: "Does it fit?" } },
  } as const;

  it.each([
    { input_tokens: 4, output_tokens: 2 },
    { prompt_tokens: 4, completion_tokens: 2 },
  ])("maps the token counts %o and keeps the generation", async (usage) => {
    const calls = stubFetch(
      Response.json({
        id: "gen-9",
        model: "test/decider",
        answers: { fits: { type: "noul", noul: 0.75 } },
        usage,
      }),
    );
    const result = await Effect.runPromise(
      service().evaluateDecisions(options),
    );
    expect(calls[0]?.url).toBe(DECISIONS_URL);
    expect(calls[0]?.body).toEqual({
      model: options.model,
      state: options.state,
      questions: options.questions,
    });
    expect(result.evaluation.answers.fits).toEqual({
      type: "noul",
      noul: 0.75,
    });
    expect(result.usage).toEqual({
      prompt_tokens: 4,
      completion_tokens: 2,
      total_tokens: 6,
    });
    expect(result.providerGenerationId).toBe("gen-9");
  });

  it("fails with the status, without the body", async () => {
    stubFetch(new Response("private detail", { status: 429 }));
    const failure = await Effect.runPromise(
      Effect.flip(service().evaluateDecisions(options)),
    );
    expect(failure).toBeInstanceOf(OpenRouterApiError);
    expect(failure).toMatchObject({
      message: "OpenRouter decision failed (HTTP 429)",
      status: 429,
      body: "",
    });
  });
});
