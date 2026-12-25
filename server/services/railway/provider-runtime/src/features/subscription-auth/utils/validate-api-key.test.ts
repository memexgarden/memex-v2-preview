import { afterEach, describe, expect, it, vi } from "vitest";
import { Effect, Exit, Fiber } from "effect";
import type { AiRuntimeProvider } from "@app/common/features/ai-runtime/types";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { validateApiKey } from "./validate-api-key";

const INTERNATIONAL = "https://api.moonshot.ai/v1/models";
const CHINA = "https://api.moonshot.cn/v1/models";

function answerWith(answers: Record<string, number | Error>) {
  const requested: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    requested.push(url);
    init.signal?.throwIfAborted();
    const answer = answers[url] ?? answers.any;
    if (answer instanceof Error) throw answer;
    return new Response(null, { status: answer });
  });
  return requested;
}

const validate = (provider: AiRuntimeProvider, key = "key") =>
  runRuntimeEffect(validateApiKey(provider, key));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("validateApiKey", () => {
  it("stores the region that accepts the key", async () => {
    const requested = answerWith({ [INTERNATIONAL]: 401, [CHINA]: 200 });
    expect(JSON.parse(await validate("kimi"))).toMatchObject({
      apiKey: "key",
      baseUrl: "https://api.moonshot.cn/v1",
    });
    expect(requested).toEqual([INTERNATIONAL, CHINA]);
  });

  it("rejects a key only when each region refuses it", async () => {
    answerWith({ any: 401 });
    await expect(validate("kimi")).rejects.toThrow(
      "kimi rejected the supplied API key",
    );
  });

  it.each(["claude", "openrouter", "kimi"] as const)(
    "rejects a key of %s that no header can carry",
    async (provider) => {
      const requested = answerWith({ any: 200 });
      for (const key of ["ключ", "a\nb"]) {
        await expect(validate(provider, key)).rejects.toThrow(
          `${provider} rejected the supplied API key`,
        );
      }
      expect(requested).toEqual([]);
    },
  );

  it("reports a region without an answer instead of a rejected key", async () => {
    answerWith({
      [INTERNATIONAL]: new TypeError("fetch failed"),
      [CHINA]: 401,
    });
    await expect(validate("kimi")).rejects.toThrow("fetch failed");
  });

  it.each(["claude", "codex", "grok", "kimi"] as const)(
    "does not reject a key of %s when the provider is busy or down",
    async (provider) => {
      for (const status of [429, 503]) {
        answerWith({ any: status });
        await expect(validate(provider)).rejects.toThrow(
          `${provider} key validation failed (${status})`,
        );
      }
    },
  );

  it("ends a check that takes too long", async () => {
    answerWith({ any: 200 });
    const limit = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation(() => AbortSignal.abort(new Error("Too slow")));
    await expect(validate("claude")).rejects.toThrow("Too slow");
    await expect(validate("kimi")).rejects.toThrow("Too slow");
    expect(limit).toHaveBeenCalledWith(15_000);
  });

  it("stops the request with its caller", async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return new Promise(() => undefined);
    });
    const stopped = await runRuntimeEffect(
      Effect.gen(function* () {
        const check = yield* Effect.forkChild(validateApiKey("claude", "key"));
        yield* Effect.promise(() => vi.waitUntil(() => signal));
        yield* Fiber.interrupt(check);
        return yield* Fiber.await(check);
      }),
    );
    expect(Exit.hasInterrupts(stopped)).toBe(true);
    expect(signal?.aborted).toBe(true);
  });
});
