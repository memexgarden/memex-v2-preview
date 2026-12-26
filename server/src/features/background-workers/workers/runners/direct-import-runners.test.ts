import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { createAutoTaggingBackfillRunner } from "./auto-tagging-backfill";
import { createSaveContentBulkImportRunner } from "./save-content-bulk-import";

const consoleLike = { log() {}, warn() {}, error() {} };
const result = { completed: 1, failed: 0, skipped: 0 };
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function recordRuns<Call>() {
  const calls: Call[] = [];
  const releases: Array<() => void> = [];
  const process = (call: Call) =>
    Effect.promise(
      () =>
        new Promise<typeof result>((resolve) => {
          calls.push(call);
          releases.push(() => resolve(result));
        }),
    );
  return { calls, releases, process };
}

const runners = [
  {
    name: "bulk import",
    key: "parentRequestId",
    create: (unfinished: string[]) => {
      const runs = recordRuns<unknown>();
      const runner = createSaveContentBulkImportRunner({
        consoleLike,
        createLogic: () => ({
          listUnfinishedImports: () => Effect.succeed(unfinished),
          endOldImports: () => Effect.void,
          processImport: runs.process,
        }),
      });
      return { runner, ...runs };
    },
  },
  {
    name: "auto-tagging backfill",
    key: "batchId",
    create: (unfinished: string[]) => {
      const runs = recordRuns<unknown>();
      const runner = createAutoTaggingBackfillRunner({
        consoleLike,
        createLogic: () => ({
          listUnfinishedBackfills: () => Effect.succeed(unfinished),
          processBackfill: runs.process,
        }),
      });
      return { runner, ...runs };
    },
  },
];

describe.each(runners)("$name runner", ({ key, create }) => {
  it("runs once more for a call during a run, and others at the same time", async () => {
    const { runner, calls, releases } = create([]);
    const first = runner.run({ [key]: "a" });
    await tick();
    const during = runner.run({ [key]: "a" });
    const other = runner.run({ [key]: "b" });
    await tick();
    expect(calls).toEqual([
      { [key]: "a", recovery: false },
      { [key]: "b", recovery: false },
    ]);

    releases[0]!();
    await first;
    await tick();
    expect(calls).toHaveLength(3);
    releases[1]!();
    releases[2]!();
    await expect(Promise.all([during, other])).resolves.toEqual([
      result,
      result,
    ]);
  });

  it("resumes unfinished work once at start, and stops during it", async () => {
    const { runner, calls } = create(["a", "b"]);
    await runner.start();
    await tick();
    expect(calls).toEqual([
      { [key]: "a", recovery: true },
      { [key]: "b", recovery: true },
    ]);
    await runner.stop();
    await expect(runner.run({ [key]: "a" })).rejects.toThrow("stopping");
  });

  it("refuses a call that names nothing", async () => {
    await expect(create([]).runner.run({})).rejects.toThrow(key);
  });
});
