import { storageQuotaRequest } from "../../storage-quota/types";
import type { BackgroundWorkersRuntimeDependencies } from "./runtime-dependencies";
import {
  isAuthorizedBearer,
  readJsonBody,
  sendJson,
  type BackgroundWorkerRequest,
} from "./runtime-helpers";

export async function handleStorageQuotaRequest(
  { request, response, requestId }: BackgroundWorkerRequest,
  deps: Pick<
    BackgroundWorkersRuntimeDependencies,
    "captureException" | "executeStorageQuota"
  >,
) {
  const headers = { "x-request-id": requestId };
  if (
    !isAuthorizedBearer(
      request,
      process.env.MEMEX_STORAGE_WORKER_TOKEN?.trim() ?? "",
    )
  ) {
    sendJson(response, 401, { error: "Unauthorized" }, headers);
    return;
  }
  let payload: unknown;
  try {
    payload = await readJsonBody(request);
  } catch {
    sendJson(response, 400, { error: "Invalid quota request" }, headers);
    return;
  }
  const parsed = storageQuotaRequest.safeParse(payload);
  if (!parsed.success) {
    sendJson(response, 400, { error: "Invalid quota request" }, headers);
    return;
  }
  try {
    const result = await deps.executeStorageQuota(parsed.data);
    sendJson(response, 200, result, headers);
  } catch (error) {
    void deps.captureException(error, {
      context: "background-workers.storage-quota",
    });
    sendJson(response, 503, { error: "Storage quota unavailable" }, headers);
  }
}
