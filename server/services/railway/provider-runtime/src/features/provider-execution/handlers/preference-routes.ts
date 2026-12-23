import type { AuthenticatedRequest } from "../../core/utils/authenticated-request";
import { readJsonBody, writeJson } from "../../core/utils/http";
import { corsHeaders } from "../../core/utils/request-headers";
import { isTaskKind } from "../logic/execution-request-logic";
import type { TaskPreferenceLogic } from "../logic/task-preference-logic";
import type { TaskSelectionLogic } from "../logic/task-selection-logic";

interface PreferenceRouteDeps {
  taskSelection: Pick<TaskSelectionLogic, "resolve">;
  taskPreferences: Pick<TaskPreferenceLogic, "get" | "put">;
}

/** Answers the `/preferences/…` routes. Returns false for another path. */
export async function handlePreferenceRequest(
  deps: PreferenceRouteDeps,
  { request, response, url, auth }: AuthenticatedRequest,
): Promise<boolean> {
  const selectionMatch = url.pathname.match(
    /^\/preferences\/([^/]+)\/selection$/,
  );
  if (request.method === "GET" && selectionMatch) {
    const taskKind = decodeURIComponent(selectionMatch[1]);
    if (!isTaskKind(taskKind)) throw new Error("Invalid task kind");
    const selection = await deps.taskSelection.resolve({
      userId: auth.userId,
      taskKind,
      requestedConnectionId: url.searchParams.get("connectionId") ?? undefined,
      requestedModel: url.searchParams.get("modelId") ?? undefined,
    });
    writeJson(response, 200, { selection }, corsHeaders());
    return true;
  }

  const preferenceMatch = url.pathname.match(/^\/preferences\/([^/]+)$/);
  if (preferenceMatch) {
    const taskKind = decodeURIComponent(preferenceMatch[1]);
    if (!isTaskKind(taskKind)) throw new Error("Invalid task kind");
    if (request.method === "GET") {
      const preference = await deps.taskPreferences.get({
        userId: auth.userId,
        taskKind,
      });
      writeJson(response, 200, { preference }, corsHeaders());
      return true;
    }
    if (request.method === "PUT") {
      const body = await readJsonBody<{
        connectionId?: string | null;
        modelId?: string | null;
        betaEnabled?: boolean;
      }>(request);
      const preference = await deps.taskPreferences.put({
        userId: auth.userId,
        taskKind,
        body,
      });
      writeJson(response, 200, { preference }, corsHeaders());
      return true;
    }
  }

  return false;
}
