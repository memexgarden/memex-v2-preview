import { Effect } from "effect";
import type {
  MemexServicesCredential,
  MemexServicesOpenRouterPath,
  MemexServicesOpenRouterResponse,
} from "@app/common/features/memex-services/contracts";
import { MemexServicesClient } from "./memex-services-client";
import type { EmbeddingResponse } from "../../open-router/types";
import {
  MemexServicesError,
  type MemexServicesEmbeddings,
  type MemexServicesOpenRouter,
} from "../types";

export const createMemexServicesClient = (
  credential: MemexServicesCredential,
  origin: string,
): MemexServicesClient => new MemexServicesClient(credential, origin);

/** Embeddings paid with the credits of the memex.garden account whose credential the caller read. */
export function createMemexServicesEmbeddings(
  origin: string,
): MemexServicesEmbeddings {
  return {
    requestEmbeddings: (
      credential: MemexServicesCredential | null,
      ...request: Parameters<MemexServicesClient["requestEmbeddings"]>
    ): Effect.Effect<EmbeddingResponse, unknown> => {
      if (!credential) {
        return Effect.fail(
          new MemexServicesError("MEMEX_SERVICES_NOT_CONNECTED"),
        );
      }
      return createMemexServicesClient(credential, origin).requestEmbeddings(
        ...request,
      );
    },
  };
}

/** OpenRouter calls paid with the credits of the memex.garden account whose credential the caller read. */
export function createMemexServicesOpenRouter(
  origin: string,
): MemexServicesOpenRouter {
  return {
    request: (
      credential: MemexServicesCredential | null,
      path: MemexServicesOpenRouterPath,
      body: Record<string, unknown>,
      signal?: AbortSignal,
    ): Effect.Effect<MemexServicesOpenRouterResponse, unknown> => {
      if (!credential) {
        return Effect.fail(
          new MemexServicesError("MEMEX_SERVICES_NOT_CONNECTED"),
        );
      }
      return createMemexServicesClient(credential, origin).requestOpenRouter(
        path,
        body,
        signal,
      );
    },
  };
}
