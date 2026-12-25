import { describe, expect, it, onTestFinished } from "vitest";
import { ProviderRuntimeService } from "@app/common/features/ai-runtime/services/provider-runtime-service";
import { createTestBackend } from "../../core/tests/api";
import { ZERO_USAGE } from "../../core/tests/test-open-router-responses";
import { TestOpenRouterService } from "../../core/tests/test-open-router-service";
import { createTestBackendServices } from "../../core/tests/test-services";
import type { OpenRouterChatOptions } from "../../open-router/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { identifyTranscriptSpeakerIds } from "../handlers/video-enrichment-operations";
import { ContentSummaryLogic } from "./content-summary-logic";
import { createEnrichment } from "./test-paid-enrichment";
import { savedContent } from "./test-saved-content";

const userId = "user-1";

/** Never answers. A stop ends it through its signal, as a provider request. */
const waitForStop = (signal?: AbortSignal) =>
  new Promise<never>((_resolve, reject) => {
    const end = () => reject(signal?.reason);
    if (signal?.aborted) end();
    signal?.addEventListener("abort", end);
  });

const isImageRequest = ({ messages }: OpenRouterChatOptions) =>
  typeof messages.at(-1)?.content !== "string";

describe("a stop of the enrichment", () => {
  it.each([
    ["the text of the thumbnail", true, 1],
    ["the summary", false, 2],
  ])(
    "ends the model request for %s",
    async (_result, stopsAtImage, requestCount) => {
      const backend = await createTestBackend();
      onTestFinished(() => backend.close());
      const stop = new AbortController();
      const requests: OpenRouterChatOptions[] = [];
      const openRouter = new TestOpenRouterService();
      openRouter.setMockResponse("chat", (request) => {
        requests.push(request);
        if (isImageRequest(request) !== stopsAtImage) {
          return { content: "A thumbnail", usage: ZERO_USAGE };
        }
        stop.abort();
        return waitForStop(request.signal);
      });
      const item = await createEnrichment({
        backend,
        saved: { ...(await savedContent.youtube()), services: { openRouter } },
        faults: {},
      });

      expect(await item.enrich({ signal: stop.signal })).toMatchObject({
        status: "rejected",
        reason: { name: "RequestCancelledError" },
      });

      expect(requests).toHaveLength(requestCount);
      expect(requests.at(-1)?.signal?.aborted).toBe(true);
      expect(item.reports()).toEqual([]);
    },
    60_000,
  );
});

/** A user with a connected provider, whose task runs until the stop. */
function createStoppedTask() {
  const stop = new AbortController();
  let tasks = 0;
  const executeProviderRuntimeTask = async ({
    signal,
  }: {
    signal?: AbortSignal;
  }) => {
    tasks += 1;
    stop.abort();
    return waitForStop(signal);
  };
  const errors: unknown[] = [];
  const services = createTestBackendServices();
  const log = () => {};
  return {
    stop,
    errors,
    taskCount: () => tasks,
    executeProviderRuntimeTask,
    services: {
      ...services,
      logger: { debug: log, info: log, warn: log, error: log },
      backendSentry: {
        ...services.backendSentry,
        captureException: (error: unknown) => {
          errors.push(error);
        },
      },
    },
  };
}

it("does not ask another provider for a stopped summary", async () => {
  const task = createStoppedTask();
  let fallbacks = 0;
  const openRouter = new TestOpenRouterService();
  openRouter.setMockResponse("chat", () => {
    fallbacks += 1;
    return { content: "A summary", usage: ZERO_USAGE };
  });
  const providerRuntime = new ProviderRuntimeService({});
  providerRuntime.listConnectionsForUser = async () =>
    [{ provider: "codex", status: "connected" }] as Awaited<
      ReturnType<ProviderRuntimeService["listConnectionsForUser"]>
    >;
  const logic = new ContentSummaryLogic({
    ...({} as ConstructorParameters<typeof ContentSummaryLogic>[0]),
    services: { ...task.services, openRouter, providerRuntime },
    executeProviderRuntimeTask: task.executeProviderRuntimeTask,
  });

  await expect(
    runBoundaryEffect(
      logic.summarizeForIndexing({
        text: "The text of a page",
        userId,
        onError: (error) => {
          task.errors.push(error);
        },
      }),
      { signal: task.stop.signal },
    ),
  ).rejects.toThrow("Request cancelled");

  expect(task.taskCount()).toBe(1);
  expect(fallbacks).toBe(0);
  expect(task.errors).toEqual([]);
});

it("does not ask a second time for stopped speaker names", async () => {
  const task = createStoppedTask();

  await expect(
    identifyTranscriptSpeakerIds({
      deps: {
        aiRuntimeWorkflow: {
          executeProviderRuntimeTask: task.executeProviderRuntimeTask,
        },
        contentEnrichmentTiming: {
          speakerIdentification: false,
          transcription: false,
        },
        userId,
        services: {
          ...task.services,
          openRouter: new TestOpenRouterService(),
          providerRuntime: undefined,
        },
      },
      context: { contentType: "youtube", title: "An interview" },
      transcript: {
        en: [{ offset: "0:00", duration: 5, text: "Hello", speakerId: "1" }],
      },
      signal: task.stop.signal,
    }),
  ).rejects.toThrow("Request cancelled");

  expect(task.taskCount()).toBe(1);
  expect(task.errors).toEqual([]);
});
