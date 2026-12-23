import { Effect } from "effect";
import { expect, test, vi } from "vitest";
import type { MemexServicesStorageInterface } from "../../memex-services/storage/types";
import type {
  OpenRouterChatServiceInterface,
  OpenRouterEmbeddingServiceInterface,
} from "../../open-router/types";
import type { BackendDatabaseClient } from "../database/database";
import { RequestCancelledError } from "../utils/boundary-effect";
import { createLazyOpenRouter, createOpenRouter } from "./create-open-router";

const billingContext = {
  billingScope: "content_entity_processing",
  processingJobId: "job",
} as const;

test.each(["generateEmbedding", "generateEmbeddings"] as const)(
  "the signal of a caller stops %s",
  async (name) => {
    const started = vi.fn();
    const stopped = vi.fn();
    const pending = () =>
      Effect.sync(started).pipe(
        Effect.andThen(Effect.never),
        Effect.onInterrupt(() => Effect.sync(stopped)),
      );
    const transport = {
      hasApiKey: () => true,
      supportsChat: () => Effect.succeed(true),
      supportsEmbeddings: () => Effect.succeed(true),
      [name]: pending,
    };
    const openRouter = createLazyOpenRouter(() =>
      createOpenRouter({
        db: {} as BackendDatabaseClient,
        openRouterChat: transport as unknown as OpenRouterChatServiceInterface,
        openRouterEmbeddings:
          transport as unknown as OpenRouterEmbeddingServiceInterface,
        memexServices: {} as MemexServicesStorageInterface,
      }),
    );
    const client = new AbortController();
    const options = { signal: client.signal };
    const call =
      name === "generateEmbeddings"
        ? openRouter.generateEmbeddings(["text"], billingContext, options)
        : openRouter[name]("text", billingContext, options);
    const outcome = expect(call).rejects.toThrow(RequestCancelledError);
    await vi.waitFor(() => expect(started).toHaveBeenCalledTimes(1));

    client.abort();

    await outcome;
    expect(stopped).toHaveBeenCalledTimes(1);
  },
);
