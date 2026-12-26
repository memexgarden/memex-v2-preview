import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { MediaTranscriptionCall } from "../../../media-transcription/logic/media-transcription-logic";
import { createMediaTranscriptionRunner } from "./media-transcription";

function setUp(unfinished: Array<{ id: string; content_entity_id: string }>) {
  const runs: MediaTranscriptionCall[][] = [];
  const releases: Array<() => void> = [];
  const runner = createMediaTranscriptionRunner({
    consoleLike: { log() {}, warn() {}, error() {} },
    createLogic: () => ({
      listUnfinishedRequests: () => Effect.succeed(unfinished),
      endOldRequests: () => Effect.void,
      processRequests: (calls) =>
        Effect.promise(
          () =>
            new Promise((resolve) => {
              runs.push(calls);
              releases.push(() =>
                resolve({ completed: calls.length, failed: 0, skipped: 0 }),
              );
            }),
        ),
    }),
  });
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { runner, runs, releases, tick };
}

describe("media transcription runner", () => {
  it("runs every request named during a run of the same post", async () => {
    const { runner, runs, releases, tick } = setUp([]);
    const call = (...requestIds: string[]) =>
      runner.run({ contentEntityId: "post", requestIds });
    const first = call("a");
    await tick();
    const later = [call("b"), call("c")];
    await tick();
    expect(runs).toHaveLength(1);

    releases[0]!();
    await first;
    await tick();
    releases[1]!();
    await Promise.all(later);

    expect(runs.map((calls) => calls.map((c) => c.requestId))).toEqual([
      ["a"],
      ["b", "c"],
    ]);
  });

  it("resumes unfinished requests once at start and stops without waiting for them", async () => {
    const { runner, runs, tick } = setUp([
      { id: "a", content_entity_id: "post" },
      { id: "b", content_entity_id: "post" },
    ]);

    await runner.start();
    await tick();
    expect(runs).toEqual([
      [
        { requestId: "a", recovery: true, retryFailed: false },
        { requestId: "b", recovery: true, retryFailed: false },
      ],
    ]);

    await runner.stop();
    await expect(
      runner.run({ contentEntityId: "post", requestIds: ["a"] }),
    ).rejects.toThrow("stopping");
  });

  it("rejects a call that names no request", async () => {
    const { runner } = setUp([]);
    await expect(runner.run({ contentEntityId: "post" })).rejects.toThrow(
      "requestIds",
    );
  });
});
