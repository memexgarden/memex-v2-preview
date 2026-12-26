import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type {
  ExecuteMemexActionOutput,
  MemexMcpToolDefinition,
} from "@app/common/features/agent-actions/types";
import {
  toWebMcpToolResult,
  type WebMcpToolDefinition,
  type WebMcpToolResult,
} from "@/features/webmcp/services/types";
import { runPageTool } from "../utils/run-page-tool";
import type {
  DashboardInPageMcpHandlers,
  InPageMcpServiceDeps,
  InPageMcpServiceInterface,
} from "./types";

interface DashboardMcpTarget {
  tools: MemexMcpToolDefinition[];
  call: (
    toolName: string,
    args: Record<string, unknown>,
  ) => Effect.Effect<unknown, unknown>;
}

type JsonRpcId = string | number | null;

type JsonRpcRequest = {
  jsonrpc: "2.0";
  id?: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
};

type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: JsonRpcId; result: unknown }
  | {
      jsonrpc: "2.0";
      id: JsonRpcId;
      error: { code: number; message: string; data?: unknown };
    };

type DashboardInPageMcpApi = {
  readonly transport: "in-page-json-rpc-2.0";
  readonly lifecycle: "dashboard-mounted";
  request: (request: JsonRpcRequest) => Promise<JsonRpcResponse>;
};

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const methodNotFound = new Error("Method not found");

const asRecord = (value: unknown): Record<string, unknown> => {
  if (value == null) {
    return {};
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Tool arguments must be an object");
  }
  return value as Record<string, unknown>;
};

export class InPageMcpService implements InPageMcpServiceInterface {
  private api: DashboardInPageMcpApi | null = null;
  private mounted: AbortController | null = null;

  constructor(private readonly deps: InPageMcpServiceDeps) {}

  async mount(): Promise<WebMcpToolDefinition[]> {
    if (this.api != null) {
      return [];
    }

    // Browser agents can discover the endpoint immediately. Load schemas on its
    // first call, or when the browser supports native tool registration.
    const loadTarget = this.compileTarget();
    const loadToolDefinitions = loadTarget.pipe(
      Effect.map(({ tools }) =>
        tools.map((tool) => ({
          name: tool.name,
          title: tool.title,
          description: tool.description,
          annotations: tool.annotations,
          inputSchema: tool.jsonSchema,
        })),
      ),
    );

    const mounted = new AbortController();
    this.mounted = mounted;
    const callTool = (name: string, args: Record<string, unknown>) =>
      runPageTool({
        signal: mounted.signal,
        load: loadTarget,
        execute: ({ call }) =>
          call(name, args).pipe(Effect.map(toWebMcpToolResult)),
      });

    const runMethod = ({
      method,
      params: rawParams,
    }: JsonRpcRequest): Effect.Effect<unknown, unknown> => {
      if (method === "tools/list") {
        return runPageTool({
          signal: mounted.signal,
          load: loadToolDefinitions,
          execute: (tools) => Effect.succeed({ tools }),
        });
      }
      if (method !== "tools/call") return Effect.fail(methodNotFound);
      return Effect.try({
        try: () => {
          const { name, arguments: args } = asRecord(rawParams);
          if (typeof name !== "string") {
            throw new Error("tools/call requires a tool name");
          }
          return { name, args: asRecord(args) };
        },
        catch: (error) => error,
      }).pipe(Effect.flatMap(({ name, args }) => callTool(name, args)));
    };

    const request = (rpcRequest: JsonRpcRequest): Promise<JsonRpcResponse> => {
      const id = rpcRequest?.id ?? null;
      const fail = (code: number, message: string): JsonRpcResponse => ({
        jsonrpc: "2.0",
        id,
        error: { code, message },
      });
      if (rpcRequest?.jsonrpc !== "2.0" || !rpcRequest.method) {
        return Promise.resolve(fail(-32600, "Invalid Request"));
      }
      return runBoundaryEffect(
        runMethod(rpcRequest).pipe(
          // The page agent gets an answer also when a tool throws.
          Effect.catchDefect(Effect.fail),
          Effect.match({
            onSuccess: (result): JsonRpcResponse => ({
              jsonrpc: "2.0",
              id,
              result,
            }),
            onFailure: (error) =>
              error === methodNotFound
                ? fail(-32601, methodNotFound.message)
                : fail(-32602, getErrorMessage(error)),
          }),
        ),
      );
    };

    this.api = Object.freeze({
      transport: "in-page-json-rpc-2.0" as const,
      lifecycle: "dashboard-mounted" as const,
      request,
    });
    Object.defineProperty(this.deps.window, "memexDashboardMcp", {
      configurable: true,
      enumerable: true,
      value: this.api,
      writable: false,
    });

    this.deps.document.addEventListener(
      "memex:mcp:request",
      this.handleDocumentRequest,
    );

    if (
      !("modelContext" in this.deps.document) ||
      this.deps.document.modelContext == null
    ) {
      return [];
    }
    const api = this.api;
    const toolDefinitions = await runBoundaryEffect(loadToolDefinitions);
    if (this.api !== api) return [];
    return toolDefinitions.map((tool) => ({
      ...tool,
      execute: (input) => runBoundaryEffect(callTool(tool.name, input)),
    }));
  }

  private compileTarget(): Effect.Effect<DashboardMcpTarget, unknown> {
    const { handlers } = this.deps;
    return Effect.gen(function* () {
      const [
        { compileMemexMcpTarget },
        { buildMemexMcpTools },
        { resolveMemexActionCall },
      ] = yield* Effect.tryPromise({
        try: () =>
          Promise.all([
            import("@app/common/features/core/utils/agent-actions/agent-action-compiler"),
            import("@app/common/features/core/utils/agent-actions/agent-action-mcp-tools"),
            import("@app/common/features/core/utils/agent-actions/agent-action-tree"),
          ]),
        catch: (error) => error,
      });
      const target = compileMemexMcpTarget<
        DashboardInPageMcpHandlers,
        ExecuteMemexActionOutput
      >({
        target: "dashboard-ui",
        executors: {
          ["dashboard.show_search"]: async ({ action, input, context }) => ({
            status: "completed",
            actionId: action.id,
            output: await context.search(input),
          }),
          ["dashboard.select_view"]: async ({ action, input, context }) => ({
            status: "completed",
            actionId: action.id,
            output: await context.selectView(input),
          }),
          ["dashboard.open_views"]: async ({ action, context }) => ({
            status: "completed",
            actionId: action.id,
            output: await context.openViews(),
          }),
          ["dashboard.open_settings"]: async ({ action, context }) => ({
            status: "completed",
            actionId: action.id,
            output: await context.openSettings(),
          }),
        },
      });
      const view = { actions: target.actions, surface: "mcp" as const };
      const call = Effect.fnUntraced(function* (
        toolName: string,
        args: Record<string, unknown>,
      ) {
        if (toolName !== "read" && toolName !== "write") {
          return yield* Effect.fail(
            new Error(`Unknown dashboard MCP tool: ${toolName}`),
          );
        }
        const resolved = yield* Effect.try({
          try: () => resolveMemexActionCall(args, view),
          catch: (error) => error,
        });
        if (resolved.kind === "answer") return resolved.answer;
        const { action, input } = resolved;
        return yield* target.executeAction(
          { toolName, actionId: action.id, input, surface: view.surface },
          handlers,
        );
      });
      return { tools: buildMemexMcpTools(view), call };
    });
  }

  unmount(): void {
    this.deps.document.removeEventListener(
      "memex:mcp:request",
      this.handleDocumentRequest,
    );

    const scopedWindow = this.deps.window as Window & {
      memexDashboardMcp?: DashboardInPageMcpApi;
    };
    if (scopedWindow.memexDashboardMcp === this.api) {
      delete scopedWindow.memexDashboardMcp;
    }
    this.api = null;
    this.mounted?.abort();
    this.mounted = null;
  }

  private readonly handleDocumentRequest = (event: Event): void => {
    if (!(event instanceof CustomEvent) || this.api == null) {
      return;
    }
    const request = event.detail as JsonRpcRequest;
    void this.api.request(request).then((response) => {
      this.deps.document.dispatchEvent(
        new CustomEvent("memex:mcp:response", { detail: response }),
      );
    });
  };
}
