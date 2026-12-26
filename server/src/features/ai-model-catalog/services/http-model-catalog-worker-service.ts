import { Effect, Schedule } from "effect";
import type {
  ModelCatalogRefreshParams,
  ModelCatalogWorkerServiceInterface,
} from "../types";
import {
  ModelCatalogWorkerError,
  readErrorMessage,
} from "../utils/model-catalog-worker-error";

const MODEL_CATALOG_REFRESH_PATH = "/internal/model-catalog/refresh";

// Longer than the workers' own limits for the two catalog reads.
const REQUEST_TIMEOUT = "60 seconds";

export class HttpModelCatalogWorkerService implements ModelCatalogWorkerServiceInterface {
  constructor(
    private readonly deps: {
      serviceUrl: string;
      authToken: string;
      fetch: typeof fetch;
    },
  ) {}

  refresh(params: ModelCatalogRefreshParams): Effect.Effect<void, unknown> {
    const serviceUrl = this.deps.serviceUrl.trim().replace(/\/+$/, "");
    if (!serviceUrl)
      return Effect.fail(new Error("The background workers URL is not set"));
    return Effect.tryPromise({
      try: (signal) =>
        this.deps.fetch(`${serviceUrl}${MODEL_CATALOG_REFRESH_PATH}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.deps.authToken.trim()}`,
          },
          body: JSON.stringify(params),
          signal,
        }),
      catch: (error) =>
        new ModelCatalogWorkerError(
          `The background workers did not answer: ${error instanceof Error ? error.message : String(error)}`,
          true,
        ),
    }).pipe(
      Effect.flatMap((response) =>
        response.ok
          ? Effect.promise(async () => {
              await response.body?.cancel();
            })
          : Effect.promise(() => response.text()).pipe(
              Effect.flatMap((body) =>
                Effect.fail(
                  new ModelCatalogWorkerError(
                    `The model list refresh failed: ${readErrorMessage(body, response.status)}`,
                    response.status === 503,
                  ),
                ),
              ),
            ),
      ),
      Effect.retry({
        while: (error) => error.isTransient,
        times: 3,
        schedule: Schedule.exponential("1 seconds"),
      }),
      Effect.timeoutOrElse({
        duration: REQUEST_TIMEOUT,
        orElse: () =>
          Effect.fail(new Error("The model list refresh took too long")),
      }),
    );
  }
}
