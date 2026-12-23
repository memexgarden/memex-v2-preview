import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { CaptureBackgroundWorkerException } from "../types";
import {
  isAuthorizedBearer,
  readJsonBody,
  resolveBackgroundWorkerAuthToken,
  sendJson,
  type BackgroundWorkerRequest,
} from "./runtime-helpers";

const LOCK_NAME = "memex-background-worker:model-catalog-refresh";

type RefreshOpenRouterModels = (params: {
  userId: string;
}) => Promise<{ acquired: boolean }>;

/**
 * Two refreshes that overlap can mark each other's rows unavailable. Calls in
 * this process share one refresh, and a Postgres lock keeps out the process
 * that a deploy replaces.
 */
async function loadModelCatalogRefresh(
  captureException: CaptureBackgroundWorkerException,
): Promise<RefreshOpenRouterModels> {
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
  return ({ userId }) =>
    lock.runExclusive({
      lockName: LOCK_NAME,
      onClientError: (error) =>
        void captureException(error, {
          context: "background-workers.model-catalog-refresh.lock",
        }),
      job: () =>
        runBoundaryEffect(
          deps.aiModelCatalogWorkflow.refreshOpenRouterModels({
            userId,
            refreshedAt: new Date(deps.getServerTimestamp()).toISOString(),
          }),
        ),
    });
}

/** Answers `POST /internal/model-catalog/refresh` when the refresh has ended. */
export function createModelCatalogRefreshRoute(deps: {
  captureException: CaptureBackgroundWorkerException;
  loadRefresh?: () => Promise<RefreshOpenRouterModels>;
}) {
  const loadRefresh =
    deps.loadRefresh ?? (() => loadModelCatalogRefresh(deps.captureException));
  let refresh: RefreshOpenRouterModels | undefined;
  let active: ReturnType<RefreshOpenRouterModels> | null = null;

  async function start(userId: string) {
    refresh ??= await loadRefresh();
    return refresh({ userId });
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
    active ??= start(userId).finally(() => {
      active = null;
    });
    try {
      const { acquired } = await active;
      if (acquired) sendJson(response, 200, { refreshed: true }, headers);
      else
        sendJson(
          response,
          503,
          { error: "Another process refreshes the model list now" },
          headers,
        );
    } catch (error) {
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
