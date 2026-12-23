import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { MEMEX_PRICES } from "@app/common/features/core/utils/billing/memex-services-prices";
import type { MemexPrices } from "@app/common/features/memex-services/types";
import { MemexPricesLogic } from "./memex-prices-logic";

const HOUR_MS = 60 * 60 * 1000;

function setUp(answers: Array<MemexPrices | Error>) {
  let now = 0;
  let requests = 0;
  const logic = new MemexPricesLogic({
    now: () => now,
    memexGarden: {
      fetchPrices: () =>
        Effect.suspend(() => {
          const answer = answers[requests++];
          return answer instanceof Error || !answer
            ? Effect.fail(answer ?? new Error("no answer"))
            : Effect.succeed(answer).pipe(Effect.delay(1));
        }),
    },
  });
  return {
    read: () => Effect.runPromise(logic.read()),
    wait: (ms: number) => void (now += ms),
    countRequests: () => requests,
  };
}

describe("MemexPricesLogic", () => {
  it("answers with its own prices on memex.garden", async () => {
    const logic = new MemexPricesLogic({ memexGarden: null, now: () => 0 });
    expect(await Effect.runPromise(logic.read())).toBe(MEMEX_PRICES);
  });

  it("shares one request and keeps its answer for one hour", async () => {
    const first = { ...MEMEX_PRICES };
    const second = { ...MEMEX_PRICES };
    const { read, wait, countRequests } = setUp([first, second]);
    const answers = await Promise.all([read(), read()]);
    expect(answers[0]).toBe(first);
    expect(answers[1]).toBe(first);
    wait(HOUR_MS - 1);
    expect(await read()).toBe(first);
    expect(countRequests()).toBe(1);
    wait(1);
    expect(await read()).toBe(second);
  });

  it("asks again after a failure", async () => {
    const { read, countRequests } = setUp([
      new Error("unavailable"),
      MEMEX_PRICES,
    ]);
    await expect(read()).rejects.toThrow("unavailable");
    expect(await read()).toBe(MEMEX_PRICES);
    expect(countRequests()).toBe(2);
  });
});
