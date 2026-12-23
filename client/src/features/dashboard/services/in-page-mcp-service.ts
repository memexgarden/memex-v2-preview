import type {
  ExecuteMemexActionOutput,
  MemexMcpToolName,
} from "@app/common/features/agent-actions/types";
import {
  toWebMcpToolResult,
  type WebMcpToolDefinition,
  type WebMcpToolResult,
} from "@/features/webmcp/services/types";
import type {
  DashboardInPageMcpHandlers,
  InPageMcpServiceDeps,
  InPageMcpServiceInterface,
} from "./types";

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

  constructor(private readonly deps: InPageMcpServiceDeps) {}

  async mount(): Promise<WebMcpToolDefinition[]> {
    if (this.api != null) {
      return [];
    }

    // Browser agents can discover the endpoint immediately. Load schemas on its
    // first call, or when the browser supports native tool registration.
    let target: ReturnType<InPageMcpService["compileTarget"]> | undefined;
    const getTarget = () => (target ??= this.compileTarget());
    const getToolDefinitions = async () =>
      (await getTarget()).tools.map((tool) => ({
        name: tool.name,
        title: tool.title,
        description: tool.description,
        annotations: tool.annotations,
        inputSchema: tool.jsonSchema,
      }));

    const callTool = async (
      name: string,
      args: Record<string, unknown>,
    ): Promise<WebMcpToolResult> => {
      const target = await getTarget();
      if (name !== "read" && name !== "write") {
        throw new Error(`Unknown dashboard MCP tool: ${name}`);
      }
      return toWebMcpToolResult(
        await target.call(name, args, this.deps.handlers),
      );
    };

    const request = async (
      rpcRequest: JsonRpcRequest,
    ): Promise<JsonRpcResponse> => {
      const id = rpcRequest?.id ?? null;
      if (rpcRequest?.jsonrpc !== "2.0" || !rpcRequest.method) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32600, message: "Invalid Request" },
        };
      }

      try {
        if (rpcRequest.method === "tools/list") {
          return {
            jsonrpc: "2.0",
            id,
            result: { tools: await getToolDefinitions() },
          };
        }
        if (rpcRequest.method === "tools/call") {
          const params = asRecord(rpcRequest.params);
          if (typeof params.name !== "string") {
            throw new Error("tools/call requires a tool name");
          }
          return {
            jsonrpc: "2.0",
            id,
            result: await callTool(params.name, asRecord(params.arguments)),
          };
        }
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: "Method not found" },
        };
      } catch (error) {
        return {
          jsonrpc: "2.0",
          id,
          error: {
            code: -32602,
            message: getErrorMessage(error),
          },
        };
      }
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
    const toolDefinitions = await getToolDefinitions();
    if (this.api !== api) return [];
    return toolDefinitions.map((tool) => ({
      ...tool,
      execute: (input) => callTool(tool.name, input),
    }));
  }

  private async compileTarget() {
    const [
      { compileMemexMcpTarget },
      { buildMemexMcpTools },
      { resolveMemexActionCall },
    ] = await Promise.all([
      import("@app/common/features/core/utils/agent-actions/agent-action-compiler"),
      import("@app/common/features/core/utils/agent-actions/agent-action-mcp-tools"),
      import("@app/common/features/core/utils/agent-actions/agent-action-tree"),
    ]);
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
    return {
      tools: buildMemexMcpTools(view),
      call: async (
        toolName: MemexMcpToolName,
        args: Record<string, unknown>,
        handlers: DashboardInPageMcpHandlers,
      ): Promise<unknown> => {
        const call = resolveMemexActionCall(args, view);
        if (call.kind === "answer") return call.answer;
        const { action, input } = call;
        return target.executeAction(
          { toolName, actionId: action.id, input, surface: view.surface },
          handlers,
        );
      },
    };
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
