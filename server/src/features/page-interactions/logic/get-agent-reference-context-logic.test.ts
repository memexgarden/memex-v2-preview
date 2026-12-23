import { expect, it, vi } from "vitest";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import { runFunctionHandler } from "~/features/core/handlers/handler-effect";
import { waitForContentProcessingStage } from "~/features/content-processing/utils/wait-for-content-processing-stage";
import {
  getAgentReferenceContext,
  getAgentReferenceContextOptions,
} from "../handlers/get-agent-reference-context";
import { GetAgentReferenceContextLogic } from "./get-agent-reference-context-logic";

it("stops the wait for enrichment when the reader disconnects", async () => {
  const reader = new AbortController();
  const video = {
    id: "video",
    type: "youtube",
    external_id: "video",
    media: [{ type: "video", url: "https://example.com/video.mp4" }],
  };
  const loadWaitStatus = vi.fn(async () => ({ enrichment_status: "running" }));
  const materializeCanonicalChunks = vi.fn(async () => []);
  const deps = {
    userId: "reader",
    request: new Request("https://memex.example.org/", {
      method: "POST",
      signal: reader.signal,
    }),
    services: { logger: { warn: () => undefined } },
    storage: {
      contentBodies: {
        hydrateManyBodies: async (entities: unknown) => entities,
      },
      contentProcessing: { loadWaitStatus },
      pageInteractions: {
        getContentEntitiesByIds: async () => [video],
        getPageAnnotationsForServiceUser: async () => ({ contentEntities: [] }),
      },
      search: { getSearchChunkReferenceRows: async () => [] },
    },
    pageInteractionsRuntimeWorkflow: {
      contentProcessing: {
        findActiveContentProcessingRequestForContentEntity: async () => ({
          id: "request",
        }),
        waitForContentProcessingStage,
      },
      materializeCanonicalChunks,
    },
    agentReferenceContextWorkflow: {
      createLogic: async (logicDeps: FunctionHandlerDeps) =>
        new GetAgentReferenceContextLogic(logicDeps),
    },
  } as unknown as FunctionHandlerDeps;

  const read = runFunctionHandler({
    handler: getAgentReferenceContext,
    input: { contentIds: ["video"] },
    deps,
    options: getAgentReferenceContextOptions,
  });
  read.catch(() => undefined);
  await vi.waitFor(() => expect(loadWaitStatus).toHaveBeenCalledTimes(2));

  reader.abort();
  await expect(read).rejects.toMatchObject({ name: "RequestCancelledError" });
  const loads = loadWaitStatus.mock.calls.length;
  await new Promise((resolve) => setTimeout(resolve, 600));

  expect(loadWaitStatus).toHaveBeenCalledTimes(loads);
  expect(materializeCanonicalChunks).not.toHaveBeenCalled();
});
