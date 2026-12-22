import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { ZodRawShape } from "zod";
import {
  getMemexAction,
  getMemexActionApprovalMode,
} from "@app/common/features/core/utils/agent-actions/agent-action-discovery";
import {
  getMemexActionPurpose,
  MCP_PURPOSE_DISCOVERY_TOOL,
  MEMEX_ACTION_PURPOSES,
  type MemexActionPurposeDefinition,
} from "~/features/mcp-server/utils/agent-action-purposes";
import {
  getMemexRuntimeMcpToolDefinitions,
  listMemexRuntimeMcpTools,
} from "@app/common/features/core/utils/agent-actions/agent-action-mcp-runtime-tools";
import type {
  MemexActionDefinition,
  MemexActionId,
} from "@app/common/features/agent-actions/types";
import {
  AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY,
  AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
} from "@app/common/features/ai-runtime/types";
import { getErrorMessage } from "../../core/utils/error-message";
import type { McpRuntimeContext } from "../types";
import { MCP_BACKEND_TARGET } from "./mcp-backend-actions";
import {
  buildSourceRegistrationEnvelope,
  getSourceBearingPayload,
  summarizeSourcePayload,
} from "./mcp-source-result";
import { buildMcpResponse, type McpToolResponse } from "./mcp-tool-response";
import { labelUntrustedContent } from "./register-tools-from-catalog-helpers";

type McpToolDefinition = {
  name: string;
  title: string;
  description: string;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
  };
  inputSchema: ZodRawShape;
  order: number;
  execute: (args: Record<string, unknown>) => Promise<McpToolResponse>;
};

function requireActionScopes(
  action: MemexActionDefinition,
  context: McpRuntimeContext,
) {
  if (!context.enforceScopes) {
    return;
  }

  for (const scope of action.requiredScopes) {
    if (!context.grantedScopes?.includes(scope)) {
      throw new Error(`Connector token is missing required scope: ${scope}`);
    }
  }
}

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

function discoverBackendActions(
  args: Record<string, unknown>,
  context: McpRuntimeContext,
) {
  const requestedMaxActions =
    typeof args.maxActions === "number" && Number.isFinite(args.maxActions)
      ? Math.max(1, Math.min(args.maxActions, 8))
      : 6;

  return MCP_BACKEND_TARGET.discoverActions({
    request: args.request as string,
    maxActions: requestedMaxActions,
    grantedScopes: context.enforceScopes ? context.grantedScopes : undefined,
  }).map((card) => ({
    ...card,
    approval: getMemexActionApprovalMode(getMemexAction(card.id), "agent"),
  }));
}

function hasGrantedScopes(
  action: MemexActionDefinition,
  context: McpRuntimeContext,
): boolean {
  return (
    !context.enforceScopes ||
    action.requiredScopes.every((scope) =>
      context.grantedScopes?.includes(scope),
    )
  );
}

async function isPurposeEnabled(
  purpose: MemexActionPurposeDefinition,
  context: McpRuntimeContext,
): Promise<boolean> {
  if (!purpose.featureFlagId) {
    return true;
  }
  const userId = context.userDeps.userId;
  return userId
    ? context.userDeps.mcpRuntimeWorkflow.isFeatureEnabledForUser(
        context.userDeps,
        userId,
        purpose.featureFlagId,
      )
    : false;
}

function getPurposeActions(
  purpose: MemexActionPurposeDefinition,
  context: McpRuntimeContext,
) {
  return MCP_BACKEND_TARGET.actions.flatMap((action) => {
    const description = purpose.actions[action.id];
    return description && hasGrantedScopes(action.definition, context)
      ? [{ ...action.card, description }]
      : [];
  });
}

async function discoverByPurpose(
  args: Record<string, unknown>,
  context: McpRuntimeContext,
) {
  const purposes = (
    await Promise.all(
      MEMEX_ACTION_PURPOSES.map(async (purpose) =>
        (await isPurposeEnabled(purpose, context)) &&
        getPurposeActions(purpose, context).length > 0
          ? [purpose]
          : [],
      ),
    )
  ).flat();
  if (args.purpose === undefined) {
    return {
      purposes: purposes.map(({ id, description }) => ({
        purpose: id,
        description,
      })),
    };
  }
  const purpose = purposes.find(({ id }) => id === args.purpose);
  if (!purpose) {
    throw new Error(`Memex purpose ${args.purpose} is not available`);
  }
  return { actions: getPurposeActions(purpose, context) };
}

async function requirePurposeAction(
  action: MemexActionDefinition,
  context: McpRuntimeContext,
  toolName: string,
) {
  const purpose = getMemexActionPurpose(action.id);
  if (!purpose || !(await isPurposeEnabled(purpose, context))) {
    throw new Error(`Action ${action.id} is not available through ${toolName}`);
  }
}

function buildGatewayToolDefinitions(
  context: McpRuntimeContext,
): McpToolDefinition[] {
  return MCP_BACKEND_TARGET.gateways
    .filter(
      (gateway) =>
        gateway.id === "discover_actions" ||
        MCP_BACKEND_TARGET.actions.some(
          (action) =>
            action.name === gateway.name &&
            (!context.enforceScopes ||
              action.requiredScopes.every((scope) =>
                context.grantedScopes?.includes(scope),
              )),
        ),
    )
    .map((gateway) => ({
      ...gateway,
      ...(gateway.id === "discover_actions" && context.authType !== "runtime"
        ? MCP_PURPOSE_DISCOVERY_TOOL
        : {}),
      execute:
        gateway.id === "discover_actions"
          ? async (args: Record<string, unknown>) =>
              buildMcpResponse(
                context.authType === "runtime"
                  ? {
                      actions: discoverBackendActions(args, context),
                    }
                  : await discoverByPurpose(args, context),
              )
          : async (args: Record<string, unknown>) => {
              const action = getMemexAction(args.actionId as MemexActionId);
              if (!action.bindings.mcp) {
                throw new Error(
                  `Action ${action.id} is not available through ${gateway.name}`,
                );
              }
              requireActionScopes(action, context);
              requireRuntimeAuthority(action, context);
              if (context.authType !== "runtime") {
                await requirePurposeAction(action, context, gateway.name);
              }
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
              const result = await MCP_BACKEND_TARGET.executeAction(
                {
                  toolName:
                    gateway.id === "read_action"
                      ? "read_action"
                      : "write_action",
                  actionId: action.id,
                  input: args.input as Record<string, unknown>,
                },
                context,
              );
              if (result.status !== "completed") {
                throw new Error(
                  result.status === "input_required"
                    ? `${action.id} requires input: ${result.question}`
                    : `${action.id} requires approval before it can complete`,
                );
              }
              const sourcePayload = getSourceBearingPayload({
                action,
                result,
              });
              if (sourcePayload != null) {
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
                const envelope = buildSourceRegistrationEnvelope({
                  action,
                  result,
                  payload: sourcePayload,
                });
                return buildMcpResponse(
                  labelUntrustedContent(sourcePayload.output),
                  undefined,
                  summarizeSourcePayload(sourcePayload),
                  {
                    [AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY]:
                      envelope,
                  },
                );
              }
              return buildMcpResponse(labelUntrustedContent(result));
            },
    }));
}

export function buildMcpToolDefinitions(
  context: McpRuntimeContext,
): McpToolDefinition[] {
  const gatewayDefinitions = buildGatewayToolDefinitions(context);
  const allowedRuntimeTools = new Set(
    getMemexRuntimeMcpToolDefinitions({
      grantedScopes: context.enforceScopes
        ? (context.grantedScopes ?? [])
        : undefined,
    }).map((tool) => tool.name),
  );
  const definitions = gatewayDefinitions
    .filter(
      (tool) =>
        context.authType !== "runtime" || allowedRuntimeTools.has(tool.name),
    )
    .sort((left, right) => left.order - right.order);
  const seenNames = new Set<string>();

  for (const definition of definitions) {
    if (seenNames.has(definition.name)) {
      throw new Error(`Duplicate generated MCP tool: ${definition.name}`);
    }
    seenNames.add(definition.name);
  }

  return definitions;
}

export function registerMcpToolsFromCatalog(
  server: McpServer,
  context: McpRuntimeContext,
) {
  for (const tool of buildMcpToolDefinitions(context)) {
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
}
