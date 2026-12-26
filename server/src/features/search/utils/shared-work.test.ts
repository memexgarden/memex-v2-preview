import { Effect, Fiber, References } from "effect";
import { expect, it } from "vitest";
import { joinSharedWork, startSharedWork } from "./shared-work";

it("gives a reader no work that its last reader stopped", async () => {
  const builds = new Map<string, ReturnType<typeof startSharedWork<string>>>();
  const signals: AbortSignal[] = [];
  const start = () => {
    const work = startSharedWork({
      execute: (signal) => {
        signals.push(signal);
        return Effect.never;
      },
      onEnd: () => builds.delete("block"),
    });
    builds.set("block", work);
    work.enter();
    return work;
  };
  // The first reader leaves after each possible number of steps of the second.
  for (let steps = 0; steps < 20; steps += 1) {
    const first = start();
    const second = Effect.runFork(
      joinSharedWork(() => builds.get("block")).pipe(
        Effect.provideService(References.MaxOpsBeforeYield, 1),
      ),
    );
    for (let step = 0; step < steps; step += 1)
      await new Promise((resolve) => setImmediate(resolve));
    first.leave();
    await new Promise((resolve) => setTimeout(resolve, 20));

    const isWaiting = second.pollUnsafe() === undefined;
    expect(signals.at(-1)?.aborted ?? true).toBe(!isWaiting);
    if (!isWaiting)
      expect(await Effect.runPromise(Fiber.join(second))).toBe(false);
    await Effect.runPromise(Fiber.interrupt(second));
    expect(builds.size).toBe(0);
  }
});
