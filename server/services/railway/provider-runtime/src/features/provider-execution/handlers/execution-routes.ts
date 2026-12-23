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
  ): Promise<void>;
}

/** Answers the `/executions…` routes. Returns false for another path. */
export async function handleExecutionRequest(
  deps: ExecutionRouteDeps,
  { request, response, url, auth }: AuthenticatedRequest,
): Promise<boolean> {
  if (request.method === "POST" && url.pathname === "/executions") {
    const body = await readJsonBody<Partial<AiExecutionStartRequest>>(request);
    if (!body.taskKind || !isTaskKind(body.taskKind)) {
      throw new Error("A valid taskKind is required");
    }
    const execution = await deps.executionRequests.create({
      userId: auth.userId,
      taskKind: body.taskKind,
      body,
    });
    writeJson(response, 202, { execution }, corsHeaders());
    return true;
  }

  const streamMatch = url.pathname.match(/^\/executions\/([^/]+)\/stream$/);
  if (request.method === "GET" && streamMatch) {
    await deps.streamExecution({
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
    const body = await readJsonBody<{
      decision?: "approved" | "rejected";
    }>(request);
    if (body.decision !== "approved" && body.decision !== "rejected") {
      throw new Error("A valid approval decision is required");
    }
    await deps.executionCoordinator.approve(
      auth.userId,
      decodeURIComponent(approvalMatch[1]),
      {
        approvalId: decodeURIComponent(approvalMatch[2]),
        decision: body.decision,
        decidedByUserId: auth.userId,
        decidedAt: new Date().toISOString(),
      },
    );
    writeJson(response, 202, { accepted: true }, corsHeaders());
    return true;
  }

  const cancelMatch = url.pathname.match(/^\/executions\/([^/]+)\/cancel$/);
  if (request.method === "POST" && cancelMatch) {
    await deps.executionCoordinator.cancel(
      auth.userId,
      decodeURIComponent(cancelMatch[1]),
    );
    writeJson(response, 202, { accepted: true }, corsHeaders());
    return true;
  }

  const steerMatch = url.pathname.match(/^\/executions\/([^/]+)\/steer$/);
  if (request.method === "POST" && steerMatch) {
    const body = await readJsonBody<{ text?: string }>(request);
    const text = body.text?.trim();
    if (!text) throw new Error("Steering text is required");
    await deps.executionCoordinator.steer(
      auth.userId,
      decodeURIComponent(steerMatch[1]),
      text,
    );
    writeJson(response, 202, { accepted: true }, corsHeaders());
    return true;
  }

  const executionMatch = url.pathname.match(/^\/executions\/([^/]+)$/);
  if (request.method === "GET" && executionMatch) {
    const execution = await deps.executionRequests.getExecution(
      auth.userId,
      decodeURIComponent(executionMatch[1]),
    );
    writeJson(response, 200, { execution }, corsHeaders());
    return true;
  }

  return false;
}
