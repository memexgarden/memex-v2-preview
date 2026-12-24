import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import type { WorkOwnershipServiceInterface } from "../../../core/services/types";
import { createNamedEntityIndexingRunner } from "./named-entity-indexing";

function setUp(params: { unfinished?: string[]; heldElsewhere?: string[] }) {
  const indexed: string[] = [];
  const heldKeys: string[] = [];
  const workOwnership: WorkOwnershipServiceInterface = {
    hold: (key, work) => {
      heldKeys.push(key);
      return work;
    },
    runIfFree: (key, work) =>
      params.heldElsewhere?.includes(key)
        ? Effect.succeed({ acquired: false as const })
        : Effect.map(work, (result) => ({ acquired: true as const, result })),
    waitUntilFree: () => Effect.void,
  };
  const runner = createNamedEntityIndexingRunner({
    createWork: () => ({
      indexing: {
        indexJob: (jobId) =>
          Effect.sync(() => {
            indexed.push(jobId);
            return "completed" as const;
          }),
        listUnfinishedJobIds: () => Effect.succeed(params.unfinished ?? []),
      },
      workOwnership,
    }),
  });
  return { runner, indexed, heldKeys };
}

describe("named entity indexing runner", () => {
  it("does the named job and marks it as live", async () => {
    const { runner, indexed, heldKeys } = setUp({});

    await expect(runner.run({ jobId: "job-1" })).resolves.toEqual({
      outcome: "completed",
    });

    expect(indexed).toEqual(["job-1"]);
    expect(heldKeys).toEqual(["named-entity-indexing:job-1"]);
    await expect(runner.run({})).rejects.toThrow("needs a jobId");
  });

  it("resumes unfinished jobs at start, except those of another process", async () => {
    const { runner, indexed } = setUp({
      unfinished: ["job-1", "job-2"],
      heldElsewhere: ["named-entity-indexing:job-1"],
    });

    await withExpectedConsoleCalls({
      expectations: [
        {
          method: "info",
          messageIncludes: "[named-entity-indexing-runner] recovery started",
        },
      ],
      run: async () => {
        await runner.start();
        await vi.waitFor(() => expect(indexed).toEqual(["job-2"]));
        await runner.stop();
      },
    });

    expect(indexed).toEqual(["job-2"]);
  });
});
