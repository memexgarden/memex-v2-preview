import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { BackendDatabaseClient } from "../../../core/database/database";
import type { PdfIngestionLogic } from "../../../pdf-ingestion/logic/pdf-ingestion-logic";
import type { PdfIngestionCall } from "../../../pdf-ingestion/types";
import { createPdfIngestionRunner } from "./pdf-ingestion";

function setUp(unfinishedJobIds: string[] = []) {
  const calls: PdfIngestionCall[] = [];
  const releases: Array<() => void> = [];
  const logic = {
    createRunner: () => ({
      listUnfinishedJobIds: () => Effect.succeed(unfinishedJobIds),
      endOldJobs: () => Effect.void,
      run: (call: PdfIngestionCall) =>
        Effect.promise(
          () =>
            new Promise((resolve) => {
              calls.push(call);
              releases.push(() =>
                resolve({ jobId: call.jobId, status: "completed" }),
              );
            }),
        ),
    }),
    initializePdfSource: ({
      startIngestion,
    }: Parameters<PdfIngestionLogic["initializePdfSource"]>[0]) =>
      Effect.sync(() => {
        startIngestion("job-1");
        return { contentEntityId: "paper", isNew: true, jobId: "job-1" };
      }),
  } as unknown as Pick<
    PdfIngestionLogic,
    "createRunner" | "initializePdfSource"
  >;
  const runner = createPdfIngestionRunner({
    db: {} as BackendDatabaseClient,
    childProcessEntryPath: "unused",
    consoleLike: { log() {}, warn() {}, error() {} },
    logic,
  });
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { runner, calls, releases, tick };
}

describe("PDF ingestion worker", () => {
  it("answers an initialization while the pages are still read", async () => {
    const { runner, calls, tick } = setUp();

    await expect(
      runner.initializeSource({ userId: "user-1" }),
    ).resolves.toEqual({
      contentEntityId: "paper",
      isNew: true,
      jobId: "job-1",
    });
    await tick();

    expect(calls).toEqual([{ jobId: "job-1", recovery: false }]);
    await runner.stop();
  });

  it("resumes each unfinished job once at the start", async () => {
    const { runner, calls, tick } = setUp(["job-1", "job-2"]);

    await runner.start();
    await tick();

    expect(calls).toEqual([
      { jobId: "job-1", recovery: true },
      { jobId: "job-2", recovery: true },
    ]);
    await runner.stop();
  });

  it("runs a named job, and the queued jobs without a name", async () => {
    const { runner, calls, releases, tick } = setUp(["job-2"]);
    const named = runner.run({ jobId: " job-1 " });
    await tick();
    releases[0]!();
    await expect(named).resolves.toEqual({
      jobId: "job-1",
      status: "completed",
    });

    await expect(runner.run({})).resolves.toEqual({ resumed: 1 });
    await tick();
    expect(calls[1]).toEqual({ jobId: "job-2", recovery: true });
    await expect(runner.run({ jobId: 7 })).rejects.toThrow("jobId");
    await runner.stop();
  });
});
