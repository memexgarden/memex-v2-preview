import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { callRoute } from "../../core/utils/request-test-helpers";
import { handleExecutionRequest } from "./execution-routes";
import { handlePreferenceRequest } from "./preference-routes";

type ExecutionDeps = Parameters<typeof handleExecutionRequest>[0];
type PreferenceDeps = Parameters<typeof handlePreferenceRequest>[0];

it("accepts a new execution and returns it before it ends", async () => {
  const create = vi.fn(() =>
    Effect.succeed({ id: "execution-1", status: "queued" }),
  );
  const deps = { executionRequests: { create } } as unknown as ExecutionDeps;
  const body = { taskKind: "chat", input: { type: "text", text: "Hi" } };
  const answer = await callRoute(
    (request) => handleExecutionRequest(deps, request),
    "POST",
    "/executions",
    { body },
  );
  expect(answer).toEqual({
    status: 202,
    body: { execution: { id: "execution-1", status: "queued" } },
  });
  expect(create).toHaveBeenCalledWith({
    userId: "user-1",
    taskKind: "chat",
    body,
  });
});

it("selects the account and the model that the request names", async () => {
  const resolve = vi.fn(() => Effect.succeed({ modelId: "codex::gpt" }));
  const deps = { taskSelection: { resolve } } as unknown as PreferenceDeps;
  const select = (query: string) =>
    callRoute(
      (request) => handlePreferenceRequest(deps, request),
      "GET",
      `/preferences/chat/selection${query}`,
    );
  await select("?connectionId=connection-1&modelId=codex%3A%3Agpt");
  expect(resolve).toHaveBeenLastCalledWith({
    userId: "user-1",
    taskKind: "chat",
    requestedConnectionId: "connection-1",
    requestedModel: "codex::gpt",
    waitForFirstFill: true,
  });
  await select("?waitForFirstFill=false");
  expect(resolve).toHaveBeenLastCalledWith({
    userId: "user-1",
    taskKind: "chat",
    requestedConnectionId: undefined,
    requestedModel: undefined,
    waitForFirstFill: false,
  });
});

it("leaves the paths of other handlers alone", async () => {
  const call = (path: string) =>
    Promise.all([
      callRoute(
        (request) => handleExecutionRequest({} as ExecutionDeps, request),
        "GET",
        path,
      ),
      callRoute(
        (request) => handlePreferenceRequest({} as PreferenceDeps, request),
        "GET",
        path,
      ),
    ]);
  expect(await call("/connections/connection-1")).toEqual([
    undefined,
    undefined,
  ]);
});
