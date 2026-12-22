import type { AiExecutionRequest } from "../../core/types";
import { AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID } from "../../core/utils/common-runtime-values";
import { toHttpMcpServers } from "../adapters/mcp";
import type { ProviderLaunchContext } from "../adapters/provider-runtime-adapter";

function getMetadataString(
  request: AiExecutionRequest,
  key: string,
): string | undefined {
  const value = request.metadata?.[key];
  return typeof value === "string" ? value : undefined;
}

/** The command line of `codex app-server` for one provider run. */
export function codexLaunchArgs(params: { webSearch: boolean }): string[] {
  // Memex injects MCP servers explicitly, so Codex does not need to
  // clone its plugin catalog into every disposable runtime home.
  return [
    "app-server",
    // Provider runs must use the MCP servers injected for this
    // execution. Account-level ChatGPT apps are outside Memex's
    // source, auth, and citation lifecycle and can otherwise win
    // tool selection over the injected Memex gateway.
    "--disable",
    "apps",
    "--disable",
    "remote_plugin",
    "--disable",
    "plugins",
    // Codex runs as this server's own user, so every tool that
    // runs commands or reads files here stays off. Hosted web
    // search runs on OpenAI's side; Memex tools come over MCP.
    "--disable",
    "shell_tool",
    "--disable",
    "view_image",
    "--disable",
    "image_generation",
    "--disable",
    "multi_agent",
    "--disable",
    "hooks",
    "-c",
    "agents.enabled=false",
    "-c",
    params.webSearch ? 'web_search="live"' : 'web_search="disabled"',
  ];
}

/** Opens the saved native thread, or a new one, with the MCP servers of the request. */
export function codexThreadMessage(
  context: Pick<ProviderLaunchContext, "execution" | "session" | "workspace">,
): unknown {
  const { request } = context.execution;
  const config = {
    // Model tool mode can override feature flags. Force the Memex
    // namespace to remain direct on starts and resumes. A dotted key,
    // because a `features` table would replace the --disable flags.
    "features.code_mode.direct_only_tool_namespaces": ["mcp__memex__"],
    mcp_servers: Object.fromEntries(
      toHttpMcpServers(request.mcpPolicy.servers).map((server) => [
        server.id,
        {
          url: server.url,
          http_headers: server.headers,
          required: true,
          ...(server.id === "memex"
            ? {
                enabled_tools: [
                  "discover_actions",
                  "read_action",
                  "write_action",
                ],
              }
            : {}),
          // The Memex gateway applies the action catalogue's
          // authorization and approval policy for each resolved
          // action, including the split read and write tools.
          default_tools_approval_mode: "approve",
        },
      ]),
    ),
  };
  if (context.session.nativeSessionId) {
    return {
      jsonrpc: "2.0",
      id: "thread",
      method: "thread/resume",
      params: {
        threadId: context.session.nativeSessionId,
        cwd: context.workspace,
        sandbox: "read-only",
        config,
      },
    };
  }
  return {
    jsonrpc: "2.0",
    id: "thread",
    method: "thread/start",
    params: {
      cwd: context.workspace,
      model:
        getMetadataString(request, "model") ===
        AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID
          ? undefined
          : getMetadataString(request, "model"),
      approvalPolicy: "on-request",
      sandbox: "read-only",
      config,
    },
  };
}

/** Starts a turn in the thread with the model options of the request. */
export function codexTurnMessage(params: {
  request: AiExecutionRequest;
  threadId: string;
  text: string;
}): unknown {
  const { request, threadId, text } = params;
  const thinkingLevel = getMetadataString(request, "thinkingLevel");
  const fastServiceTier =
    getMetadataString(request, "speed") === "fast"
      ? getMetadataString(request, "fastServiceTier")
      : undefined;
  return {
    jsonrpc: "2.0",
    id: "turn",
    method: "turn/start",
    params: {
      threadId,
      input: [{ type: "text", text }],
      effort:
        thinkingLevel === "none" ||
        thinkingLevel === "minimal" ||
        thinkingLevel === "low" ||
        thinkingLevel === "medium" ||
        thinkingLevel === "high" ||
        thinkingLevel === "xhigh" ||
        thinkingLevel === "max"
          ? thinkingLevel
          : undefined,
      // The tier applies to later turns of the thread too, so a
      // standard turn clears the fast tier of a resumed thread.
      serviceTier: fastServiceTier ?? null,
      outputSchema:
        request.resultContract.type === "json"
          ? request.resultContract.schema
          : undefined,
    },
  };
}

/** Stops a running turn. */
export function codexInterruptMessage(
  threadId: string,
  turnId: string,
): unknown {
  return {
    jsonrpc: "2.0",
    id: `cancel:${turnId}`,
    method: "turn/interrupt",
    params: { threadId, turnId },
  };
}
