import { AsyncLocalStorage } from "node:async_hooks";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { createProviderResponseTape } from "./provider-response-tape";

it("answers a later save from the recording without a call to the provider", async () => {
  const tape = createProviderResponseTape(new AsyncLocalStorage());
  let liveCalls = 0;
  const acquire = (handle: string) =>
    Effect.runPromise(
      tape.acquireThroughTape("x-profile", { handle }, () =>
        Effect.sync(() => {
          liveCalls += 1;
          return { handle };
        }),
      ),
    );

  const { result, recording } = await tape.recordProviderResponses(
    "memex",
    () => acquire("@Memex"),
  );
  expect(tape.isReplayingProviderResponses()).toBe(false);

  const replayed = await tape.replayProviderResponses(recording, async () => ({
    answer: await acquire("memex"),
    mode: tape.currentProviderMode("disabled"),
    replaying: tape.isReplayingProviderResponses(),
  }));

  expect(replayed).toEqual({ answer: result, mode: "memex", replaying: true });
  expect(liveCalls).toBe(1);
  expect(tape.currentProviderMode("disabled")).toBe("disabled");
});
