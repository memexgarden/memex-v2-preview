import type {
  ExecuteMemexActionInput,
  ExecuteMemexActionOutput,
  MemexActionId,
} from "@app/common/features/agent-actions/types";
import {
  compileMemexMcpTarget,
  type MemexActionExecutor,
  type MemexActionExecutorRegistry,
} from "@app/common/features/core/utils/agent-actions/agent-action-compiler";
import { MEMEX_ACTION_CATALOG } from "@app/common/features/core/utils/agent-actions/agent-action-catalog";
import type {
  CloudFunctionMap,
  CloudFunctionName,
} from "@app/common/features/cloud-functions/services/types";
import { PERSISTED_CONTENT_ENTITY_TYPES } from "@app/common/features/content-entity-types/types";
import type { EnsureTagOnContentsResult } from "../../agent-actions/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { McpRuntimeContext } from "../types";
import { buildMcpResponse, type McpToolResponse } from "./mcp-tool-response";
import { buildApiSharingLinkResponse } from "./sharing-link-response";

type SharingLinkAccess = "view" | "collaborate";

type McpActionRuntimeAdapter = (
  args: Record<string, unknown>,
  context: McpRuntimeContext,
) => Promise<McpToolResponse>;

function getAccessModeForSharingLinkAccess(
  access: SharingLinkAccess,
): "public_link" | "public_link_contribute" {
  return access === "collaborate" ? "public_link_contribute" : "public_link";
}

/** The MCP server's database role cannot write library data on hosted Memex. */
async function invokeAsUser<Name extends CloudFunctionName>(
  deps: FunctionHandlerDeps,
  name: Name,
  input: CloudFunctionMap[Name]["input"],
): Promise<CloudFunctionMap[Name]["output"]> {
  if (!deps.invokeRegisteredFunction) {
    throw new Error("Action execution is unavailable in this runtime");
  }
  return (await deps.invokeRegisteredFunction(
    name,
    input as Record<string, unknown>,
  )) as CloudFunctionMap[Name]["output"];
}

async function executeActionAsUser(
  deps: FunctionHandlerDeps,
  request: ExecuteMemexActionInput,
): Promise<ExecuteMemexActionOutput> {
  if (!deps.invokeRegisteredFunction) {
    throw new Error("Action execution is unavailable in this runtime");
  }
  return (await deps.invokeRegisteredFunction("execute-action", {
    ...request,
  })) as ExecuteMemexActionOutput;
}

async function ensureApiSharingLink(params: {
  contentId: string;
  access: SharingLinkAccess;
  deps: FunctionHandlerDeps;
}) {
  const accessMode = getAccessModeForSharingLinkAccess(params.access);
  const link = await invokeAsUser(
    params.deps,
    "ensure-shared-library-entry-link",
    { contentId: params.contentId, accessMode },
  );
  const updated =
    link.accessMode === accessMode
      ? link
      : await invokeAsUser(
          params.deps,
          "update-shared-library-entry-link-permission",
          {
            sharedResourceId: link.sharedResourceId,
            permission:
              params.access === "collaborate" ? "collaborate" : "read",
          },
        );
  return buildApiSharingLinkResponse(
    { ...link, accessMode: updated.accessMode },
    params.deps.mcpRuntimeWorkflow.shareLinkOrigin,
  );
}

async function listApiSharingLinks(params: {
  contentId?: string;
  contentType?: (typeof PERSISTED_CONTENT_ENTITY_TYPES)[number];
  access?: SharingLinkAccess;
  deps: FunctionHandlerDeps;
}) {
  const accessMode = params.access
    ? getAccessModeForSharingLinkAccess(params.access)
    : undefined;
  const response =
    await params.deps.mcpRuntimeWorkflow.listSharedLibraryEntryLinks(
      {
        contentId: params.contentId,
        contentType: params.contentType,
        accessMode,
      },
      params.deps,
    );

  return {
    links: response.links.map((link) =>
      buildApiSharingLinkResponse(
        link,
        params.deps.mcpRuntimeWorkflow.shareLinkOrigin,
      ),
    ),
  };
}

/**
 * Actions that need the database rights of execute-action. For the X keys this
 * also replaces the session check: the internal call names the user that the
 * MCP server verified, which can be an OAuth or API key login.
 */
const EXECUTE_AS_USER_ACTION_IDS: ReadonlySet<MemexActionId> = new Set([
  "agent.threads.delete",
  "settings.update",
  "settings.update_blocklist",
  "tags.create",
  "tags.delete",
  "tags.ensure_in_folder",
  "tags.remove_from_contents",
  "tags.update",
  "x.credentials.prepare",
  "x.credentials.save",
  "x.credentials.status",
]);

const MCP_BACKEND_ACTION_ADAPTERS = new Map<
  MemexActionId,
  McpActionRuntimeAdapter
>([
  [
    "library.search",
    async (args, context) => {
      const response =
        await context.userDeps.mcpRuntimeWorkflow.searchContentApi(
          args as never,
          context.userDeps,
        );
      return buildMcpResponse(response, {
        status: response.error ? "incomplete" : "completed",
        summary: response.error
          ? `Search incomplete: ${response.error}`
          : `Search complete: ${response.meta.returnedCount} items returned.`,
      });
    },
  ],
  [
    "library.save_url",
    async (args, context) =>
      buildMcpResponse(
        await invokeAsUser(
          context.userDeps,
          "save-content-by-url",
          args as never,
        ),
      ),
  ],
  [
    "tags.ensure_on_contents",
    async (args, context) => {
      const result = await executeActionAsUser(context.userDeps, {
        actionId: "tags.ensure_on_contents",
        input: args,
      });
      if (result.status !== "completed") {
        throw new Error("The tag was not attached");
      }
      const response = result.output as EnsureTagOnContentsResult;
      return buildMcpResponse(response, {
        status: response.status,
        summary: `Tag "${response.tag.name}" attached and verified for ${response.contentIds.length} content items.`,
      });
    },
  ],
  [
    "sharing.create_link",
    async (args, context) =>
      buildMcpResponse(
        await ensureApiSharingLink({
          contentId: args.contentId as string,
          access: args.access as SharingLinkAccess,
          deps: context.userDeps,
        }),
      ),
  ],
  [
    "sharing.list_links",
    async (args, context) =>
      buildMcpResponse(
        await listApiSharingLinks({
          contentId: args.contentId as string | undefined,
          contentType: args.contentType as
            (typeof PERSISTED_CONTENT_ENTITY_TYPES)[number] | undefined,
          access: args.access as SharingLinkAccess | undefined,
          deps: context.userDeps,
        }),
      ),
  ],
]);

function buildBackendActionExecutorRegistry(): MemexActionExecutorRegistry<
  McpRuntimeContext,
  ExecuteMemexActionOutput
> {
  const executors: Partial<
    Record<
      MemexActionId,
      MemexActionExecutor<McpRuntimeContext, ExecuteMemexActionOutput>
    >
  > = {};

  for (const action of MEMEX_ACTION_CATALOG) {
    if (
      !action.bindings.mcp ||
      (action.targets != null && !action.targets.includes("hosted-backend"))
    ) {
      continue;
    }
    const actionId = action.id;
    executors[actionId] = ({ input, context }) =>
      EXECUTE_AS_USER_ACTION_IDS.has(actionId)
        ? executeActionAsUser(context.userDeps, {
            actionId,
            input,
          })
        : context.userDeps.mcpRuntimeWorkflow.executeAction(
            { actionId, input },
            context.userDeps,
          );
  }

  for (const [actionId, adapter] of MCP_BACKEND_ACTION_ADAPTERS) {
    if (!executors[actionId]) {
      throw new Error(
        `MCP backend action adapter has no backend executor: ${actionId}`,
      );
    }
    executors[actionId] = async ({ input, context }) => {
      const response = await adapter(input, context);
      return {
        status: "completed",
        actionId,
        output: response.structuredContent,
      };
    };
  }

  return Object.freeze(executors);
}

const MCP_BACKEND_ACTION_EXECUTORS = buildBackendActionExecutorRegistry();
export const MCP_BACKEND_TARGET = compileMemexMcpTarget({
  target: "hosted-backend",
  executors: MCP_BACKEND_ACTION_EXECUTORS,
});
