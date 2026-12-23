import { Effect } from "effect";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { ZodRawShape } from "zod";
import { getMemexActionApprovalMode } from "@app/common/features/core/utils/agent-actions/agent-action-discovery";
import { listMemexRuntimeMcpTools } from "@app/common/features/core/utils/agent-actions/agent-action-mcp-runtime-tools";
import { buildMemexMcpTools } from "@app/common/features/core/utils/agent-actions/agent-action-mcp-tools";
import {
  createMemexActionInputError,
  getMemexActionSection,
  MemexActionInputError,
  resolveMemexActionCall,
  type MemexActionTreeView,
} from "@app/common/features/core/utils/agent-actions/agent-action-tree";
import { MEMEX_ACTION_TREE_ENTRIES } from "@app/common/features/core/utils/agent-actions/agent-action-tree-entries";
import type {
  MemexActionDefinition,
  MemexMcpToolName,
} from "@app/common/features/agent-actions/types";
import {
  AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY,
  AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
} from "@app/common/features/ai-runtime/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { getErrorMessage } from "../../core/utils/error-message";
import type { McpRuntimeContext } from "../types";
import { MCP_BACKEND_TARGET } from "./mcp-backend-actions";
import {
  buildSourceRegistrationEnvelope,
  getSourceBearingPayload,
  summarizeSourcePayload,
} from "./mcp-source-result";
import { buildMcpResponse, type McpToolResponse } from "./mcp-tool-response";
import {
  isInputErrorStatus,
  labelUntrustedContent,
} from "./register-tools-from-catalog-helpers";

type McpToolDefinition = {
  name: MemexMcpToolName;
  title: string;
  description: string;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
  };
  inputSchema: ZodRawShape;
  execute: (args: Record<string, unknown>) => Promise<McpToolResponse>;
};

function requireRuntimeAuthority(
  action: MemexActionDefinition,
  context: McpRuntimeContext,
) {
  if (
    context.authType === "runtime" &&
    getMemexActionApprovalMode(action, "agent") === "required"
  ) {
    throw new Error(
      `${action.id} needs the user's approval, which an agent run cannot give. It was not performed. Tell the user to do it in Memex.`,
    );
  }
}

function requireSourceProtocol(
  action: MemexActionDefinition,
  context: McpRuntimeContext,
) {
  if (
    action.sourceProjection &&
    context.authType === "runtime" &&
    context.sourceProtocolVersion !==
      AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION
  ) {
    throw new Error(
      `Runtime full-content fetch requires source protocol version ${AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION}`,
    );
  }
}

/**
 * The actions that this caller can list and run. The in-app agent sees all of
 * them; other clients only the external ones, in sections whose feature flag
 * the user has.
 */
function getActionTreeView(
  context: McpRuntimeContext,
): Effect.Effect<MemexActionTreeView, unknown> {
  return Effect.gen(function* () {
    const grantedScopes = context.enforceScopes
      ? (context.grantedScopes ?? [])
      : undefined;
    if (context.authType === "runtime") {
      return {
        actions: MCP_BACKEND_TARGET.actions,
        grantedScopes,
        surface: "agent" as const,
      };
    }

    const external = MCP_BACKEND_TARGET.actions.filter(
      (action) => MEMEX_ACTION_TREE_ENTRIES[action.id].external,
    );
    const { userId, mcpRuntimeWorkflow } = context.userDeps;
    const flags = new Set(
      external.flatMap(
        (action) => getMemexActionSection(action.id).featureFlagId ?? [],
      ),
    );
    const enabledFlags = new Set<string>();
    for (const flagId of flags) {
      const isEnabled = userId
        ? yield* Effect.tryPromise({
            try: () =>
              mcpRuntimeWorkflow.isFeatureEnabledForUser(
                context.userDeps,
                userId,
                flagId,
              ),
            catch: (error) => error,
          })
        : false;
      if (isEnabled) enabledFlags.add(flagId);
    }
    return {
      actions: external.filter((action) => {
        const { featureFlagId } = getMemexActionSection(action.id);
        return !featureFlagId || enabledFlags.has(featureFlagId);
      }),
      grantedScopes,
      surface: "mcp" as const,
    };
  });
}

function buildActionResponse(
  action: MemexActionDefinition,
  result: Awaited<ReturnType<typeof MCP_BACKEND_TARGET.executeAction>>,
  context: McpRuntimeContext,
): McpToolResponse {
  if (result.status !== "completed") {
    throw new Error(
      result.status === "input_required"
        ? `${action.id} requires input: ${result.question}`
        : `${action.id} requires approval before it can complete`,
    );
  }
  const sourcePayload = getSourceBearingPayload({ action, result });
  if (sourcePayload == null) {
    return buildMcpResponse(labelUntrustedContent(result));
  }
  if (
    context.sourceProtocolVersion !==
    AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION
  ) {
    return buildMcpResponse(
      labelUntrustedContent(sourcePayload.output),
      undefined,
      summarizeSourcePayload(sourcePayload),
    );
  }
  return buildMcpResponse(
    labelUntrustedContent(sourcePayload.output),
    undefined,
    summarizeSourcePayload(sourcePayload),
    {
      [AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY]:
        buildSourceRegistrationEnvelope({
          action,
          result,
          payload: sourcePayload,
        }),
    },
  );
}

function callTool(
  toolName: MemexMcpToolName,
  args: Record<string, unknown>,
  view: MemexActionTreeView,
  context: McpRuntimeContext,
): Effect.Effect<McpToolResponse, unknown> {
  return Effect.gen(function* () {
    const call = yield* Effect.try({
      try: () => {
        const resolved = resolveMemexActionCall(args, view);
        if (resolved.kind === "run") {
          requireRuntimeAuthority(resolved.action, context);
          requireSourceProtocol(resolved.action, context);
        }
        return resolved;
      },
      catch: (error) => error,
    });
    if (call.kind === "answer") {
      return buildMcpResponse(call.answer);
    }

    const { action, input } = call;
    const result = yield* Effect.tryPromise({
      try: () =>
        MCP_BACKEND_TARGET.executeAction(
          { toolName, actionId: action.id, input, surface: view.surface },
          context,
        ),
      catch: (error) => error,
    }).pipe(
      Effect.catch((error) =>
        error instanceof MemexActionInputError || !isInputErrorStatus(error)
          ? Effect.fail(error)
          : Effect.promise(() => getErrorMessage(error)).pipe(
              Effect.flatMap((message) =>
                Effect.fail(
                  createMemexActionInputError(message, action, view.surface),
                ),
              ),
            ),
      ),
    );
    return yield* Effect.try({
      try: () => buildActionResponse(action, result, context),
      catch: (error) => error,
    });
  });
}

export function buildMcpToolDefinitions(
  context: McpRuntimeContext,
): Effect.Effect<McpToolDefinition[], unknown> {
  return getActionTreeView(context).pipe(
    Effect.map((view) =>
      buildMemexMcpTools(view).map((tool) => ({
        name: tool.name,
        title: tool.title,
        description: tool.description,
        annotations: tool.annotations,
        inputSchema: tool.inputSchema,
        // A submitted write finishes even if the client disconnects.
        execute: (args: Record<string, unknown>) =>
          runBoundaryEffect(callTool(tool.name, args, view, context)),
      })),
    ),
  );
}

export function registerMcpToolsFromCatalog(
  server: McpServer,
  context: McpRuntimeContext,
): Effect.Effect<void, unknown> {
  return buildMcpToolDefinitions(context).pipe(
    Effect.map((tools) => {
      for (const tool of tools) {
        server.registerTool(
          tool.name,
          {
            title: tool.title,
            description: tool.description,
            annotations: tool.annotations,
            inputSchema: tool.inputSchema,
          },
          async (args) => {
            try {
              return await tool.execute(args);
            } catch (error) {
              const message = await getErrorMessage(error);
              if (error instanceof Error && error.message === message) {
                throw error;
              }
              throw new Error(message);
            }
          },
        );
      }
      if (context.authType === "runtime") {
        server.server.setRequestHandler(ListToolsRequestSchema, async () => ({
          tools: listMemexRuntimeMcpTools({
            grantedScopes: context.enforceScopes
              ? (context.grantedScopes ?? [])
              : undefined,
          }),
        }));
      }
    }),
  );
}
