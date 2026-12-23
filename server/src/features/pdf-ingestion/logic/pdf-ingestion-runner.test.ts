import { describe, expect, it, vi } from "vitest";
import { PdfNativeDocumentService } from "../services/pdf-native-document-service";
import { TestPdfIngestionStorage } from "../storage/test-pdf-ingestion-storage";
import {
  createLogRecorder,
  createTestPdfIngestionDeps,
  paperBytes,
  runnerConfig,
} from "../utils/test-pdf-ingestion-deps";
import { PdfIngestionLogic } from "./pdf-ingestion-logic";

function setupPdfIngestionTest() {
  const logger = createLogRecorder();
  const test = createTestPdfIngestionDeps({
    storage: new TestPdfIngestionStorage(),
    logger,
    nativeDocuments: new PdfNativeDocumentService({ logger }),
  });
  return { ...test, logic: new PdfIngestionLogic(test.deps) };
}

function drainEntries({ logger }: ReturnType<typeof setupPdfIngestionTest>) {
  return logger.entries
    .filter(({ message }) => message.includes("Drain"))
    .map(({ message, fields }) => [message.split("] ")[1], fields?.reason]);
}

describe("PDF ingestion runner", () => {
  it("drains at the start, on a notification and on the fallback timer, until it stops", async () => {
    const test = setupPdfIngestionTest();
    const runner = test.logic.createRunner(runnerConfig);

    await runner.start();
    expect(test.notifications.channel).toBe("pdf_ingestion_pending");
    expect(test.intervals).toMatchObject([{ ms: 60_000, live: true }]);
    await vi.waitFor(() =>
      expect(drainEntries(test)).toEqual([
        ["Drain started", "startup"],
        ["Drain succeeded", "startup"],
      ]),
    );

    test.notifications.onNotification!("job-9");
    await vi.waitFor(() =>
      expect(drainEntries(test).slice(2)).toEqual([
        ["Drain started", "notify"],
        ["Drain succeeded", "notify"],
      ]),
    );

    test.intervals[0].callback();
    await vi.waitFor(() =>
      expect(drainEntries(test).slice(4)).toEqual([
        ["Drain started", "fallback-timer"],
        ["Drain succeeded", "fallback-timer"],
      ]),
    );

    await runner.stop();
    expect(test.notifications.closed).toBe(1);
    expect(test.intervals[0].live).toBe(false);
    await runner.stop();
    expect(test.notifications.closed).toBe(1);
  });

  it("claims a queued job and transcribes its pages", async () => {
    const test = setupPdfIngestionTest();
    test.storage.addEntity({ id: "paper" });
    const job = test.storage.addJob({
      id: "job-1",
      content_entity_id: "paper",
    });
    test.storage.objects.set(
      `pdf-assets/${job.source_storage_path}`,
      paperBytes,
    );

    await expect(
      test.logic.createRunner(runnerConfig).run(),
    ).resolves.toMatchObject({
      mode: "claim",
      claimed: 1,
      results: [{ jobId: "job-1", result: { status: "running" } }],
      pageResult: { claimedCount: 12, completedCount: 12 },
    });
    expect(test.storage.jobs.get("job-1")?.status).toBe("completed");
  });

  it("shares a drain in flight, and queues a direct run of another job", async () => {
    const test = setupPdfIngestionTest();
    const runner = test.logic.createRunner(runnerConfig);

    const claims = [runner.run(), runner.run()];
    const direct = runner.run({ jobId: " job-1 " });

    const [first, second] = await Promise.all(claims);
    expect(second).toBe(first);
    await expect(direct).resolves.toMatchObject({
      mode: "single",
      jobId: "job-1",
      result: { message: "Job not found" },
    });
    expect(drainEntries(test)).toEqual([
      ["Drain started", "direct-claim"],
      ["Drain skipped because it is already running", "direct-claim"],
      ["Drain succeeded", "direct-claim"],
      ["Drain started", "direct"],
      ["Drain succeeded", "direct"],
    ]);
  });

  it("rejects a failed run and works again after it", async () => {
    const test = setupPdfIngestionTest();
    const runner = test.logic.createRunner(runnerConfig);
    test.storage.failNext("claimIngestionJobs", {
      message: "connection lost",
      code: "08006",
    });

    await expect(runner.run()).rejects.toMatchObject({
      message: "connection lost",
      code: "08006",
    });
    await expect(runner.run()).resolves.toMatchObject({ claimed: 0 });
  });

  it("keeps the timer when LISTEN fails, and skips both when they are off", async () => {
    const failing = setupPdfIngestionTest();
    failing.notifications.startError = new Error("LISTEN refused");
    const runner = failing.logic.createRunner(runnerConfig);
    await runner.start();
    expect(failing.intervals).toHaveLength(1);
    expect(failing.logger.entries).toContainEqual({
      level: "error",
      message:
        "[pdf-ingestion-runner] Failed to start LISTEN/NOTIFY; falling back to timer-only sweeps",
      fields: { error: failing.notifications.startError },
    });
    await runner.stop();

    const disabled = setupPdfIngestionTest();
    await disabled.logic
      .createRunner({
        ...runnerConfig,
        listenEnabled: false,
        fallbackSweepMs: 0,
      })
      .start();
    expect(disabled.notifications.channel).toBeUndefined();
    expect(disabled.intervals).toEqual([]);
    await vi.waitFor(() => expect(drainEntries(disabled)).toHaveLength(2));
  });
});
