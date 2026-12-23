import { Effect } from "effect";
import type { AiExecutionStartRequest } from "../../core/types";
import type { AuthenticatedRequest } from "../../core/utils/authenticated-request";
import { readJsonBody, writeJson } from "../../core/utils/http";
import { corsHeaders } from "../../core/utils/request-headers";
import {
  isTaskKind,
  type ExecutionRequestLogic,
} from "../logic/execution-request-logic";
import type { ExecutionCoordinator } from "../utils/execution-coordinator";
import type { streamExecution } from "../utils/stream-execution";

interface ExecutionRouteDeps {
  executionRequests: Pick<ExecutionRequestLogic, "create" | "getExecution">;
  executionCoordinator: Pick<
    ExecutionCoordinator,
    "approve" | "cancel" | "steer"
  >;
  streamExecution(
    params: Pick<
      Parameters<typeof streamExecution>[0],
      "request" | "response" | "userId" | "executionId" | "after"
    >,
  ): Effect.Effect<void, unknown>;
}

/** Answers the `/executions…` routes. Returns false for another path. */
export function handleExecutionRequest(
  deps: ExecutionRouteDeps,
  { request, response, url, auth }: AuthenticatedRequest,
): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    if (request.method === "POST" && url.pathname === "/executions") {
      const body = yield* Effect.tryPromise({
        try: () => readJsonBody<Partial<AiExecutionStartRequest>>(request),
        catch: (error) => error,
      });
      if (!body.taskKind || !isTaskKind(body.taskKind)) {
        return yield* Effect.fail(new Error("A valid taskKind is required"));
      }
      const execution = yield* Effect.tryPromise({
        try: () =>
          deps.executionRequests.create({
            userId: auth.userId,
            taskKind: body.taskKind!,
            body,
          }),
        catch: (error) => error,
      });
      writeJson(response, 202, { execution }, corsHeaders());
      return true;
    }

    const streamMatch = url.pathname.match(/^\/executions\/([^/]+)\/stream$/);
    if (request.method === "GET" && streamMatch) {
      yield* deps.streamExecution({
        request,
        response,
        userId: auth.userId,
        executionId: decodeURIComponent(streamMatch[1]),
        after: Math.max(0, Number(url.searchParams.get("after") ?? 0) || 0),
      });
      return true;
    }

    const approvalMatch = url.pathname.match(
      /^\/executions\/([^/]+)\/approvals\/([^/]+)\/decision$/,
    );
    if (request.method === "POST" && approvalMatch) {
      const body = yield* Effect.tryPromise({
        try: () =>
          readJsonBody<{
            decision?: "approved" | "rejected";
          }>(request),
        catch: (error) => error,
      });
      if (body.decision !== "approved" && body.decision !== "rejected") {
        return yield* Effect.fail(
          new Error("A valid approval decision is required"),
        );
      }
      yield* Effect.tryPromise({
        try: () =>
          deps.executionCoordinator.approve(
            auth.userId,
            decodeURIComponent(approvalMatch[1]),
            {
              approvalId: decodeURIComponent(approvalMatch[2]),
              decision: body.decision!,
              decidedByUserId: auth.userId,
              decidedAt: new Date().toISOString(),
            },
          ),
        catch: (error) => error,
      });
      writeJson(response, 202, { accepted: true }, corsHeaders());
      return true;
    }

    const cancelMatch = url.pathname.match(/^\/executions\/([^/]+)\/cancel$/);
    if (request.method === "POST" && cancelMatch) {
      yield* deps.executionCoordinator.cancel(
        auth.userId,
        decodeURIComponent(cancelMatch[1]),
      );
      writeJson(response, 202, { accepted: true }, corsHeaders());
      return true;
    }

    const steerMatch = url.pathname.match(/^\/executions\/([^/]+)\/steer$/);
    if (request.method === "POST" && steerMatch) {
      const body = yield* Effect.tryPromise({
        try: () => readJsonBody<{ text?: string }>(request),
        catch: (error) => error,
      });
      const text = body.text?.trim();
      if (!text) {
        return yield* Effect.fail(new Error("Steering text is required"));
      }
      yield* Effect.tryPromise({
        try: () =>
          deps.executionCoordinator.steer(
            auth.userId,
            decodeURIComponent(steerMatch[1]),
            text,
          ),
        catch: (error) => error,
      });
      writeJson(response, 202, { accepted: true }, corsHeaders());
      return true;
    }

    const executionMatch = url.pathname.match(/^\/executions\/([^/]+)$/);
    if (request.method === "GET" && executionMatch) {
      const execution = yield* Effect.tryPromise({
        try: () =>
          deps.executionRequests.getExecution(
            auth.userId,
            decodeURIComponent(executionMatch[1]),
          ),
        catch: (error) => error,
      });
      writeJson(response, 200, { execution }, corsHeaders());
      return true;
    }

    return false;
  });
}
