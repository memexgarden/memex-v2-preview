import { Effect } from "effect";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { isWorkerStop } from "../../core/utils/direct-work";
import type { ModelCatalogRefreshParams } from "../../ai-model-catalog/types";
import type { CaptureBackgroundWorkerException } from "../types";
import {
  isAuthorizedBearer,
  readJsonBody,
  resolveBackgroundWorkerAuthToken,
  sendJson,
  sendStopping,
  type BackgroundWorkerRequest,
} from "./runtime-helpers";

const LOCK_NAME = "memex-background-worker:model-catalog-refresh";

type RefreshModelCatalogs = (
  params: ModelCatalogRefreshParams,
) => Effect.Effect<{ acquired: boolean }, unknown>;

/**
 * Two refreshes that overlap can mark each other's rows unavailable. Calls in
 * this process for the same catalogs share one refresh, and a Postgres lock keeps out the process
 * that a deploy replaces.
 */
async function loadModelCatalogRefresh(
  captureException: CaptureBackgroundWorkerException,
): Promise<RefreshModelCatalogs> {
  const {
    createWorkerDatabaseClient,
    createWorkerFunctionDeps,
    createWorkerLockService,
  } = await import("./dependencies.js");
  const deps = createWorkerFunctionDeps({
    db: createWorkerDatabaseClient(),
    requestUrl: "http://localhost/background-workers/model-catalog-refresh",
  });
  const lock = createWorkerLockService("memex-model-catalog-refresh-lock");
  return (params) =>
    lock.runExclusive({
      lockName: LOCK_NAME,
      onClientError: (error) =>
        void captureException(error, {
          context: "background-workers.model-catalog-refresh.lock",
        }),
      job: Effect.suspend(() =>
        deps.aiModelCatalogWorkflow.refreshCatalogs({
          ...params,
          refreshedAt: new Date(deps.getServerTimestamp()).toISOString(),
        }),
      ),
    });
}

/** Answers `POST /internal/model-catalog/refresh` when the refresh has ended. */
export function createModelCatalogRefreshRoute(deps: {
  captureException: CaptureBackgroundWorkerException;
  /** Aborts when the workers stop. */
  signal: AbortSignal;
  loadRefresh?: () => Promise<RefreshModelCatalogs>;
}) {
  const loadRefresh =
    deps.loadRefresh ?? (() => loadModelCatalogRefresh(deps.captureException));
  let refresh: RefreshModelCatalogs | undefined;
  const active = new Map<boolean, Promise<{ acquired: boolean }>>();

  async function start(params: ModelCatalogRefreshParams) {
    refresh ??= await loadRefresh();
    return runBoundaryEffect(refresh(params), { signal: deps.signal });
  }

  return async ({ request, response, requestId }: BackgroundWorkerRequest) => {
    const headers = { "x-request-id": requestId };
    if (!isAuthorizedBearer(request, resolveBackgroundWorkerAuthToken())) {
      sendJson(response, 401, { error: "Unauthorized" }, headers);
      return;
    }
    let payload: unknown;
    try {
      payload = await readJsonBody(request);
    } catch {
      payload = null;
    }
    const userId =
      payload && typeof payload === "object" && "userId" in payload
        ? payload.userId
        : null;
    if (typeof userId !== "string" || !userId) {
      sendJson(response, 400, { error: "userId is required" }, headers);
      return;
    }
    const classesOnly =
      payload !== null &&
      typeof payload === "object" &&
      "classesOnly" in payload &&
      payload.classesOnly === true;
    let running = active.get(classesOnly);
    if (!running) {
      running = start({ userId, classesOnly }).finally(() => {
        active.delete(classesOnly);
      });
      active.set(classesOnly, running);
    }
    try {
      const { acquired } = await running;
      if (acquired) sendJson(response, 200, { refreshed: true }, headers);
      else
        sendJson(
          response,
          503,
          { error: "Another process refreshes the model list now" },
          headers,
        );
    } catch (error) {
      if (isWorkerStop(error)) {
        sendStopping({ response, requestId });
        return;
      }
      void deps.captureException(error, {
        context: "background-workers.model-catalog-refresh",
      });
      sendJson(
        response,
        502,
        { error: error instanceof Error ? error.message : String(error) },
        headers,
      );
    }
  };
}
