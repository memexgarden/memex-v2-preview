import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { mcpServer } from "../handlers";
import { McpServerLogic } from "./mcp-server-logic";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function toolCall(name: string, args: Record<string, unknown>) {
  return {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  };
}

const SEARCH = toolCall("read_action", {
  actionId: "library.search",
  input: { query: "notes" },
});
const LIST_VIEWS = toolCall("read_action", {
  actionId: "views.list",
  input: {},
});
const SAVE = toolCall("write_action", {
  actionId: "library.save_url",
  input: { url: "https://example.com/a" },
});
const CREATE_VIEW = toolCall("write_action", {
  actionId: "views.create",
  input: { name: "Reading" },
});

function setup(body: unknown) {
  const caller = new AbortController();
  const userId = deferred<string | null>();
  const search = vi.fn(async (_input: unknown, _deps: FunctionHandlerDeps) => ({
    results: [],
    meta: { returnedCount: 0 },
  }));
  const executeAction = vi.fn(
    async (request: { actionId: string }, _deps: FunctionHandlerDeps) => ({
      status: "completed",
      actionId: request.actionId,
      output: { done: true },
    }),
  );
  const invoke = vi.fn(async (..._args: unknown[]) => ({ id: "content-1" }));
  const charge = vi.fn(async () => undefined);
  const logError = vi.fn();
  const authenticate = vi.fn(() => userId.promise);
  const deps = {
    request: new Request("https://memex.example/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "x-api-key": randomUUID(),
      },
      body: JSON.stringify(body),
      signal: caller.signal,
    }),
    storage: {
      mcpServer: {},
      user: { findUserIdByApiKey: authenticate },
    },
    services: { logger: { error: logError } },
    invokeRegisteredFunction: invoke,
    mcpRuntimeWorkflow: {
      appOrigin: "https://memex.example",
      shareLinkOrigin: "https://memex.example",
      chargeUsageBalance: charge,
      executeAction,
      isFeatureEnabledForUser: async () => true,
      isReadAction: (actionId: string) =>
        actionId === "library.search" || actionId === "views.list",
      searchContentApi: search,
    },
    mcpServerWorkflow: {
      createLogic: async (requestDeps: FunctionHandlerDeps) =>
        new McpServerLogic(requestDeps),
    },
  } as unknown as FunctionHandlerDeps;
  return {
    answer: mcpServer(undefined, deps),
    authenticate,
    caller,
    charge,
    executeAction,
    invoke,
    logError,
    search,
    signIn: () => userId.resolve("user-1"),
  };
}

describe("MCP request ownership", () => {
  it("does not charge or start a read whose caller left during sign-in", async () => {
    const mcp = setup(SEARCH);
    await vi.waitFor(() => expect(mcp.authenticate).toHaveBeenCalled());

    mcp.caller.abort();
    mcp.signIn();

    await expect(mcp.answer).rejects.toMatchObject({ httpStatus: 499 });
    expect(mcp.charge).not.toHaveBeenCalled();
    expect(mcp.search).not.toHaveBeenCalled();
    expect(mcp.logError).not.toHaveBeenCalled();
  });

  it("releases a running read when its caller leaves", async () => {
    const mcp = setup(SEARCH);
    mcp.search.mockImplementation(() => new Promise(() => undefined));
    mcp.signIn();
    await vi.waitFor(() => expect(mcp.search).toHaveBeenCalled());

    mcp.caller.abort();

    await expect(mcp.answer).rejects.toMatchObject({ httpStatus: 499 });
    expect(mcp.logError).not.toHaveBeenCalled();
  });

  it("gives the nested calls of a read the caller's signal", async () => {
    const mcp = setup(LIST_VIEWS);
    mcp.executeAction.mockImplementation(async (request, deps) => {
      await deps.invokeRegisteredFunction!("list-views", {});
      return {
        status: "completed",
        actionId: request.actionId,
        output: { done: true },
      };
    });
    mcp.signIn();

    expect((await mcp.answer).status).toBe(200);
    const options = mcp.invoke.mock.calls[0]?.[2] as { signal?: AbortSignal };
    expect(options.signal?.aborted).toBe(false);
    mcp.caller.abort();
    expect(options.signal?.aborted).toBe(true);
  });

  it.each([
    ["one write", CREATE_VIEW],
    ["a batch that holds a write", [LIST_VIEWS, CREATE_VIEW]],
  ])("charges and finishes %s after its caller left", async (_name, body) => {
    const mcp = setup(body);
    await vi.waitFor(() => expect(mcp.authenticate).toHaveBeenCalled());

    mcp.caller.abort();
    mcp.signIn();
    await mcp.answer.catch(() => undefined);

    await vi.waitFor(() =>
      expect(mcp.executeAction).toHaveBeenCalledWith(
        expect.objectContaining({ actionId: "views.create" }),
        expect.anything(),
      ),
    );
    expect(mcp.charge).toHaveBeenCalledTimes(1);
    for (const [, deps] of mcp.executeAction.mock.calls) {
      expect(deps.request?.signal.aborted).toBe(false);
      expect(deps.request?.headers.get("x-api-key")).toBeTruthy();
    }
  });

  it("gives a nested save no signal and keeps the result shape", async () => {
    const mcp = setup(SAVE);
    mcp.signIn();

    const response = await mcp.answer;

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: { structuredContent: { output: { id: "content-1" } } },
    });
    expect(mcp.invoke).toHaveBeenCalledWith(
      "save-content-by-url",
      { url: "https://example.com/a" },
      { userId: "user-1", signal: undefined },
    );
  });
});
