import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { createDirectWork, WorkerStoppingError } from "./direct-work";

type Input = { key: string; value: number };

function setUp(concurrency = 1) {
  const started: Input[] = [];
  const releases: Array<() => void> = [];
  const work = createDirectWork<Input, number>({
    runnerName: "test",
    concurrency,
    keyOf: (input) => input.key,
    run: (input) =>
      Effect.tryPromise({
        try: () =>
          new Promise<number>((resolve) => {
            started.push(input);
            releases.push(() => resolve(input.value));
          }),
        catch: (error) => error,
      }),
  });
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { work, started, releases, tick };
}

describe("createDirectWork", () => {
  it("runs once more after a call that arrives during a run", async () => {
    const { work, started, releases, tick } = setUp(2);
    const first = work.submit({ key: "a", value: 1 });
    await tick();
    const second = work.submit({ key: "a", value: 2 });
    const third = work.submit({ key: "a", value: 3 });
    await tick();
    expect(started).toHaveLength(1);

    releases[0]();
    expect(await first).toBe(1);
    await tick();
    releases[1]();
    expect(await Promise.all([second, third])).toEqual([3, 3]);
    expect(started.map((input) => input.value)).toEqual([1, 3]);
  });

  it("keeps different keys within the limit", async () => {
    const { work, started, releases, tick } = setUp(1);
    const first = work.submit({ key: "a", value: 1 });
    const second = work.submit({ key: "b", value: 2 });
    await tick();
    expect(started).toHaveLength(1);
    releases[0]();
    await first;
    await tick();
    releases[1]();
    expect(await second).toBe(2);
  });

  it("interrupts running and waiting work on stop and refuses new work", async () => {
    const { work, started, tick } = setUp(1);
    const settled = Promise.allSettled([
      work.submit({ key: "a", value: 1 }),
      work.submit({ key: "b", value: 2 }),
    ]);
    await tick();
    await work.stop();
    expect((await settled).map((result) => result.status)).toEqual([
      "rejected",
      "rejected",
    ]);
    expect(started).toHaveLength(1);
    await expect(work.submit({ key: "c", value: 3 })).rejects.toBeInstanceOf(
      WorkerStoppingError,
    );
  });
});
