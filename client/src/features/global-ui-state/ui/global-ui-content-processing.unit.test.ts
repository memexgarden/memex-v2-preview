// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  buildPageEntity,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

afterEach(() => {
  vi.useRealTimers();
});

type JobStatus = {
  jobId: string;
  currentStage: string;
  overallStatus: "queued" | "running" | "completed" | "failed";
  fetchStatus: "pending" | "running" | "completed" | "failed" | "skipped";
  enrichmentStatus: "pending" | "running" | "completed" | "failed" | "skipped";
  indexingStatus: "pending" | "running" | "completed" | "failed" | "skipped";
  autoTaggingStatus: "pending" | "running" | "completed" | "failed" | "skipped";
  contentEntityId?: string;
  error?: string;
};

function buildStatus(overrides: Partial<JobStatus> = {}): JobStatus {
  return {
    jobId: "job-1",
    currentStage: "fetch",
    overallStatus: "running",
    fetchStatus: "running",
    enrichmentStatus: "pending",
    indexingStatus: "pending",
    autoTaggingStatus: "pending",
    ...overrides,
  };
}

const completedStatus = buildStatus({
  overallStatus: "completed",
  fetchStatus: "completed",
  enrichmentStatus: "completed",
  indexingStatus: "completed",
  autoTaggingStatus: "skipped",
  contentEntityId: "page-1",
});

function buildUnsavedPage(): ContentEntity {
  return { ...buildPageEntity("page-1"), unsaved: true } as ContentEntity;
}

async function setupProcessingTest(params: {
  status: () => JobStatus | null | Promise<JobStatus | null>;
  entities?: ContentEntity[];
  saveResult: unknown;
}) {
  const subscribed: Array<{ subscriptionId: string; jobId: string }> = [];
  const unsubscribed: string[] = [];
  const harness = await setupGlobalUILogicTest({
    remote: {
      pageInteractions: {
        subscribeToContentProcessingRealtime: async (request: {
          subscriptionId: string;
          jobId: string;
        }) => {
          subscribed.push(request);
        },
        unsubscribeFromContentProcessingRealtime: async (request: {
          subscriptionId: string;
        }) => {
          unsubscribed.push(request.subscriptionId);
        },
        getContentProcessingJobStatus: async () => params.status(),
        getContentEntities: async () => params.entities ?? [],
        saveContentEntity: async () => params.saveResult,
      },
    },
  });
  return { ...harness, subscribed, unsubscribed };
}

describe("global UI content processing", () => {
  it("subscribes to the job of an accepted save and stores its status", async () => {
    const { globalLogic, subscribed } = await setupProcessingTest({
      status: () => buildStatus(),
      saveResult: { processingRequestId: "job-1" },
    });

    const accepted =
      await globalLogic.saveUnsavedContentEntity(buildUnsavedPage());

    expect(accepted).toMatchObject({ id: "page-1", jobId: "job-1" });
    await vi.waitFor(() => {
      expect(globalLogic.state.contentProcessingByEntityId["page-1"]).toEqual(
        buildStatus(),
      );
    });
    expect(subscribed).toHaveLength(1);
    expect(subscribed[0]).toMatchObject({ jobId: "job-1" });
  });

  it("puts the saved entity in the cache and unsubscribes when the job completes", async () => {
    const saved = buildPageEntity("page-1", { title: "Saved title" });
    const { globalLogic, subscribed, unsubscribed } = await setupProcessingTest(
      {
        status: () => completedStatus,
        entities: [saved],
        saveResult: { processingRequestId: "job-1" },
      },
    );

    await globalLogic.saveUnsavedContentEntity(buildUnsavedPage());

    await vi.waitFor(() => {
      expect(globalLogic.state.contentEntities["page-1"]).toMatchObject({
        title: "Saved title",
      });
    });
    expect(globalLogic.state.contentEntities["page-1"]).not.toMatchObject({
      unsaved: true,
    });
    await vi.waitFor(() => {
      expect(unsubscribed).toEqual([subscribed[0].subscriptionId]);
    });
    expect(
      globalLogic.state.contentProcessingByEntityId["page-1"]?.overallStatus,
    ).toBe("completed");
  });

  it("restores the unsaved entity when the job fails to fetch the page", async () => {
    const { globalLogic } = await setupProcessingTest({
      status: () =>
        buildStatus({
          overallStatus: "failed",
          fetchStatus: "failed",
          error: "The page could not be fetched",
        }),
      saveResult: { processingRequestId: "job-1" },
    });

    await globalLogic.saveUnsavedContentEntity(buildUnsavedPage());

    await vi.waitFor(() => {
      expect(globalLogic.state.contentEntities["page-1"]).toMatchObject({
        unsaved: true,
      });
    });
    expect(
      globalLogic.state.optimisticSavedContentEntityIds.has("page-1"),
    ).toBe(false);
  });

  it("retries the status refresh after a failed read", async () => {
    let calls = 0;
    const { globalLogic, capturedErrors } = await setupProcessingTest({
      status: () => {
        calls += 1;
        if (calls === 1) {
          throw new Error("Status service is down");
        }
        return completedStatus;
      },
      entities: [buildPageEntity("page-1", { title: "Saved title" })],
      saveResult: { processingRequestId: "job-1" },
    });
    vi.useFakeTimers();

    await globalLogic.saveUnsavedContentEntity(buildUnsavedPage());
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);

    await vi.waitFor(() => {
      expect(globalLogic.state.contentEntities["page-1"]).toMatchObject({
        title: "Saved title",
      });
    });
    expect(globalLogic.state.contentEntities["page-1"]).not.toMatchObject({
      unsaved: true,
    });
    expect(calls).toBe(2);
    expect(capturedErrors.length).toBeGreaterThan(0);
  });

  it("does not track a job when the save completes at once", async () => {
    const { globalLogic, subscribed } = await setupProcessingTest({
      status: () => null,
      saveResult: buildPageEntity("page-1", { title: "Saved at once" }),
    });

    await globalLogic.saveUnsavedContentEntity(buildUnsavedPage());

    expect(globalLogic.state.contentEntities["page-1"]).toMatchObject({
      title: "Saved at once",
      unsaved: false,
    });
    expect(subscribed).toEqual([]);
  });

  it("unsubscribes from the open jobs on cleanup", async () => {
    const { globalLogic, subscribed, unsubscribed } = await setupProcessingTest(
      {
        status: () => buildStatus(),
        saveResult: { processingRequestId: "job-1" },
      },
    );
    await globalLogic.saveUnsavedContentEntity(buildUnsavedPage());
    await vi.waitFor(() => {
      expect(subscribed).toHaveLength(1);
    });

    await globalLogic.cleanup();

    await vi.waitFor(() => {
      expect(unsubscribed).toEqual([subscribed[0].subscriptionId]);
    });
  });
});
