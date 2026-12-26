import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import type { AuthenticatedRequest } from "../../core/utils/authenticated-request";
import { readJsonBody, writeJson } from "../../core/utils/http";
import { corsHeaders } from "../../core/utils/request-headers";
import { isTaskKind } from "../logic/execution-request-logic";
import type { AiRuntimeTaskKind } from "@app/common/features/ai-runtime/services/types";
import type { TaskPreferenceLogic } from "../logic/task-preference-logic";
import type { TaskSelectionLogic } from "../logic/task-selection-logic";

interface PreferenceRouteDeps {
  taskSelection: Pick<TaskSelectionLogic, "resolve">;
  taskPreferences: Pick<TaskPreferenceLogic, "get" | "put">;
}

/** Answers the `/preferences/…` routes. Returns false for another path. */
export function handlePreferenceRequest(
  deps: PreferenceRouteDeps,
  { request, response, url, auth }: AuthenticatedRequest,
): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    const { userId } = auth;
    const selectionMatch = url.pathname.match(
      /^\/preferences\/([^/]+)\/selection$/,
    );
    if (request.method === "GET" && selectionMatch) {
      const taskKind = yield* readTaskKind(selectionMatch[1]);
      const selection = yield* deps.taskSelection.resolve({
        userId,
        taskKind,
        requestedConnectionId:
          url.searchParams.get("connectionId") ?? undefined,
        requestedModel: url.searchParams.get("modelId") ?? undefined,
        waitForFirstFill: url.searchParams.get("waitForFirstFill") !== "false",
      });
      writeJson(response, 200, { selection }, corsHeaders());
      return true;
    }

    const preferenceMatch = url.pathname.match(/^\/preferences\/([^/]+)$/);
    if (!preferenceMatch) return false;
    const taskKind = yield* readTaskKind(preferenceMatch[1]);
    if (request.method === "GET") {
      const preference = yield* deps.taskPreferences.get({ userId, taskKind });
      writeJson(response, 200, { preference }, corsHeaders());
      return true;
    }
    if (request.method === "PUT") {
      const body = yield* attempt(() =>
        readJsonBody<Parameters<TaskPreferenceLogic["put"]>[0]["body"]>(
          request,
        ),
      );
      // The client can leave directly after it sent its choice.
      const preference = yield* Effect.uninterruptible(
        deps.taskPreferences.put({ userId, taskKind, body }),
      );
      writeJson(response, 200, { preference }, corsHeaders());
      return true;
    }
    return false;
  });
}

function readTaskKind(
  segment: string,
): Effect.Effect<AiRuntimeTaskKind, unknown> {
  return attempt(() => {
    const taskKind = decodeURIComponent(segment);
    if (!isTaskKind(taskKind)) throw new Error("Invalid task kind");
    return taskKind;
  });
}
