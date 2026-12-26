import { describe, expect, it } from "vitest";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { PdfNativeDocumentService } from "../services/pdf-native-document-service";
import { TestPdfIngestionStorage } from "../storage/test-pdf-ingestion-storage";
import {
  createLogRecorder,
  createTestPdfIngestionDeps,
  paperBytes,
  runnerConfig,
} from "../utils/test-pdf-ingestion-deps";
import { PdfIngestionLogic } from "./pdf-ingestion-logic";

function setupQueuedPaper() {
  const logger = createLogRecorder();
  const test = createTestPdfIngestionDeps({
    storage: new TestPdfIngestionStorage(),
    logger,
    nativeDocuments: new PdfNativeDocumentService({ logger }),
  });
  test.storage.addEntity({ id: "paper" });
  const job = test.storage.addJob({ id: "job-1", content_entity_id: "paper" });
  test.storage.objects.set(`pdf-assets/${job.source_storage_path}`, paperBytes);
  const runner = new PdfIngestionLogic(test.deps).createRunner(runnerConfig);
  return { ...test, runner };
}

describe("PDF ingestion runner", () => {
  it("resumes a job that no process works on", async () => {
    const test = setupQueuedPaper();

    await expect(
      runBoundaryEffect(test.runner.run({ jobId: "job-1", recovery: true })),
    ).resolves.toEqual({ jobId: "job-1", status: "completed" });

    expect(test.storage.jobs.get("job-1")).toMatchObject({
      status: "completed",
      processed_pages: 12,
    });
    expect(test.indexDispatches).toEqual(["paper"]);
  });

  it("does not resume a job that another process works on", async () => {
    const test = setupQueuedPaper();
    test.takenKeys.add("pdf-ingestion:job-1");

    await expect(
      runBoundaryEffect(test.runner.run({ jobId: "job-1", recovery: true })),
    ).resolves.toMatchObject({ status: "noop" });
    expect(test.storage.jobs.get("job-1")?.status).toBe("pending");
  });

  it("lists the unfinished jobs of the last day", async () => {
    const test = setupQueuedPaper();
    const now = new Date().toISOString();
    for (const status of ["pending", "running", "completed", "failed"]) {
      test.storage.addJob({
        id: status,
        content_entity_id: status,
        status,
        updated_at: now,
      });
    }

    await expect(
      runBoundaryEffect(test.runner.listUnfinishedJobIds()),
    ).resolves.toEqual(["pending", "running"]);
  });
});
