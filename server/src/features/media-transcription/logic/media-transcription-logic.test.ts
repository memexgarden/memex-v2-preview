import { Effect, Fiber } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SaveInsufficientCreditsError } from "@app/common/features/entitlements/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { MediaTranscriptionProcessingRequest } from "../storage/media-transcription-storage";
import {
  MediaTranscriptionLogic,
  type MediaTranscriptionCall,
} from "./media-transcription-logic";

type Row = MediaTranscriptionProcessingRequest & Record<string, unknown>;
type StageInput = {
  requestId: string;
  stage: string;
  completeOverall?: boolean;
};

const direct = (requestId: string): MediaTranscriptionCall => ({
  requestId,
  recovery: false,
  retryFailed: false,
});
const recovery = (requestId: string) => ({
  ...direct(requestId),
  recovery: true,
});

function row(id: string, mediaIndex: number, patch: Partial<Row> = {}): Row {
  return {
    id,
    parent_request_id: "parent",
    user_id: "user",
    content_entity_id: "post",
    content_type: "instagram",
    original_payload: {
      kind: "mediaTranscription",
      mediaIndex,
      source: { type: "url", urls: [`https://media.test/${id}.mp4`] },
    },
    overall_status: "queued",
    enrichment_status: "pending",
    indexing_status: "pending",
    fetch_attempts: 0,
    created_at: "2026-12-23T00:00:00Z",
    ...patch,
  };
}

/** The request rows in memory, with a transcription that the test controls. */
function setUp(
  rows: Row[],
  transcribe: (
    requestId: string,
  ) => Promise<{ status: string }> = async () => ({
    status: "completed",
  }),
) {
  const byId = new Map(rows.map((entry) => [entry.id, entry]));
  const transcribed: string[] = [];
  const held: string[] = [];
  const busyKeys = new Set<string>();
  const indexed: unknown[] = [];
  const captureException = vi.fn();
  const patchRow = async (id: string, patch: object) => {
    Object.assign(byId.get(id)!, patch);
  };
  const setStage = (status: string) => (input: StageInput) =>
    patchRow(input.requestId, {
      [`${input.stage}_status`]: status,
      ...(input.completeOverall ? { overall_status: "completed" } : {}),
    });
  const functionDeps = {
    userId: "user",
    storage: { contentProcessing: { updateRequest: patchRow } },
    services: {
      logger: { warn: vi.fn() },
      backendSentry: { captureException },
      workOwnership: {
        hold: (key: string, work: Effect.Effect<unknown>) => {
          held.push(key);
          return work;
        },
        runIfFree: (key: string, work: Effect.Effect<unknown>) =>
          busyKeys.has(key)
            ? Effect.succeed({ acquired: false })
            : Effect.map(work, (result) => ({ acquired: true, result })),
      },
    },
    invokeRegisteredFunction: async (_name: string, payload: unknown) => {
      indexed.push(payload);
      return { success: true };
    },
    pageInteractionsRuntimeWorkflow: {
      transcribeAndPersistContentMedia: (input: {
        processingRequestId: string;
      }) =>
        Effect.tryPromise({
          try: () => {
            transcribed.push(input.processingRequestId);
            return transcribe(input.processingRequestId);
          },
          catch: (error) => error,
        }),
      contentProcessing: {
        markContentProcessingStageRunning: setStage("running"),
        markContentProcessingStageCompleted: setStage("completed"),
        markContentProcessingStageSkipped: setStage("skipped"),
        failCurrentContentProcessingStage: (input: {
          requestId: string;
          error: Error;
        }) =>
          patchRow(input.requestId, {
            overall_status: "failed",
            last_error_message: input.error.message,
          }),
      },
    },
  } as unknown as FunctionHandlerDeps;
  const logic = new MediaTranscriptionLogic({
    storage: {
      listProcessingRequestsByIds: ({ requestIds }) =>
        Effect.sync(() =>
          requestIds.flatMap((id) => {
            const entry = byId.get(id);
            return entry ? [{ ...entry }] : [];
          }),
        ),
      listUnfinishedProcessingRequests: () => Effect.succeed([]),
    },
    createFunctionDeps: () => functionDeps,
  });
  return {
    logic,
    byId,
    transcribed,
    held,
    busyKeys,
    indexed,
    captureException,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("MediaTranscriptionLogic", () => {
  it("finishes every video of a post in media order and leaves indexing to its save", async () => {
    const test = setUp([row("second", 1), row("first", 0)]);

    const result = await Effect.runPromise(
      test.logic.processRequests([direct("second"), direct("first")]),
    );

    expect(result).toEqual({ completed: 2, failed: 0, skipped: 0 });
    expect(test.transcribed).toEqual(["first", "second"]);
    expect(test.held).toEqual([
      "content-processing:first",
      "content-processing:second",
    ]);
    expect(test.indexed).toEqual([]);
    expect(test.byId.get("second")).toMatchObject({
      overall_status: "completed",
      enrichment_status: "completed",
      indexing_status: "skipped",
      auto_tagging_status: "skipped",
      fetch_attempts: 1,
    });
  });

  it("fails a video after short retries and still transcribes the next one", async () => {
    const test = setUp([row("broken", 0), row("good", 1)], async (id) => {
      if (id === "broken") throw new Error("Provider is down");
      return { status: "completed" };
    });

    const running = Effect.runPromise(
      test.logic.processRequests([direct("broken"), direct("good")]),
    );
    await vi.runAllTimersAsync();

    expect(await running).toEqual({ completed: 1, failed: 1, skipped: 0 });
    expect(test.transcribed).toEqual(["broken", "broken", "broken", "good"]);
    expect(test.byId.get("broken")).toMatchObject({
      overall_status: "failed",
      last_error_message: "Provider is down",
    });
    expect(test.captureException).toHaveBeenCalledTimes(1);
  });

  it("does not retry or report missing credits", async () => {
    const test = setUp([row("a", 0)], async () => {
      throw new SaveInsufficientCreditsError();
    });

    await Effect.runPromise(test.logic.processRequests([direct("a")]));

    expect(test.transcribed).toEqual(["a"]);
    expect(test.byId.get("a")!.overall_status).toBe("failed");
    expect(test.captureException).not.toHaveBeenCalled();
  });

  it("resumes at indexing when the transcript was already stored", async () => {
    const test = setUp([
      row("a", 0, {
        parent_request_id: null,
        overall_status: "running",
        enrichment_status: "completed",
        fetch_attempts: 1,
      }),
    ]);

    await Effect.runPromise(test.logic.processRequests([recovery("a")]));

    expect(test.transcribed).toEqual([]);
    expect(test.indexed).toMatchObject([
      { entity_id: "post", processing_request_id: "a" },
    ]);
    expect(test.byId.get("a")!.overall_status).toBe("completed");
  });

  it("recovers only free requests and fails one that never finishes", async () => {
    const running = { overall_status: "running" };
    const test = setUp([
      row("busy", 0, running),
      row("free", 1, running),
      row("stuck", 2, { ...running, fetch_attempts: 3 }),
    ]);
    test.busyKeys.add("content-processing:busy");

    const result = await Effect.runPromise(
      test.logic.processRequests(["busy", "free", "stuck"].map(recovery)),
    );

    expect(result).toEqual({ completed: 1, failed: 1, skipped: 1 });
    expect(test.transcribed).toEqual(["free"]);
    expect(test.byId.get("stuck")!.overall_status).toBe("failed");
  });

  it("runs a failed request again only for an explicit retry", async () => {
    const test = setUp([row("a", 0, { overall_status: "failed" })]);

    await Effect.runPromise(test.logic.processRequests([direct("a")]));
    expect(test.transcribed).toEqual([]);

    await Effect.runPromise(
      test.logic.processRequests([{ ...direct("a"), retryFailed: true }]),
    );
    expect(test.byId.get("a")!.overall_status).toBe("completed");
  });

  it("leaves an interrupted request unfinished", async () => {
    const test = setUp([row("a", 0)], () => new Promise(() => {}));

    const fiber = Effect.runFork(test.logic.processRequests([direct("a")]));
    await vi.waitFor(() => expect(test.transcribed).toEqual(["a"]));
    await Effect.runPromise(Fiber.interrupt(fiber));

    expect(test.byId.get("a")!.overall_status).toBe("running");
    expect(test.captureException).not.toHaveBeenCalled();
  });

  it("gives the run back only to an interrupted request", async () => {
    const stopped = setUp([row("a", 0)], () => new Promise(() => {}));
    const fiber = Effect.runFork(stopped.logic.processRequests([direct("a")]));
    await vi.waitFor(() => expect(stopped.transcribed).toEqual(["a"]));
    expect(stopped.byId.get("a")!.fetch_attempts).toBe(1);
    await Effect.runPromise(Fiber.interrupt(fiber));
    expect(stopped.byId.get("a")!.fetch_attempts).toBe(0);

    const refused = setUp([row("a", 0)], async () => {
      throw new SaveInsufficientCreditsError();
    });
    await Effect.runPromise(refused.logic.processRequests([direct("a")]));
    expect(refused.byId.get("a")!.fetch_attempts).toBe(1);
  });

  it("does not index again what a stopped run already indexed", async () => {
    const test = setUp([
      row("a", 0, {
        parent_request_id: null,
        overall_status: "running",
        enrichment_status: "completed",
        indexing_status: "completed",
      }),
    ]);

    await Effect.runPromise(test.logic.processRequests([recovery("a")]));

    expect(test.transcribed).toEqual([]);
    expect(test.indexed).toEqual([]);
    expect(test.byId.get("a")).toMatchObject({
      overall_status: "completed",
      indexing_status: "completed",
    });
  });
});
