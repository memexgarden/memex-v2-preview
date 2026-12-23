import {
  type ExecuteMemexActionInput,
  type ExecuteMemexActionOutput,
  type MemexActionId,
} from "@app/common/features/agent-actions/types";
import { getMemexAction } from "@app/common/features/core/utils/agent-actions/agent-action-discovery";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  asRecord,
  invoke,
  requireUserId,
  buildCreateAnnotationSaveInput,
  getRequiredString,
} from "./action-input";
import { executeTagAndViewAction } from "./execute-tag-view-actions";

async function executeHydrateReferences(params: {
  deps: FunctionHandlerDeps;
  input: Record<string, unknown>;
}): Promise<unknown> {
  const references = Array.isArray(params.input.references)
    ? params.input.references
    : [];
  const hydrated = await Promise.all(
    references.map(async (reference) => {
      const item = asRecord(reference);
      const clientReferenceId =
        typeof item.clientReferenceId === "string"
          ? item.clientReferenceId
          : crypto.randomUUID();
      if (item.kind === "content_id" && typeof item.contentId === "string") {
        const entities = (await invoke({
          deps: params.deps,
          name: "get-content-entities",
          input: {
            contentIds: [item.contentId],
            includeHtml: item.includeHtml === true,
            includeTranscript: true,
          },
        })) as Array<{ id?: string }>;
        return {
          clientReferenceId,
          kind: "content_id",
          status: "resolved",
          contentEntityId: entities[0]?.id ?? item.contentId,
          contentEntity: entities[0],
        };
      }
      if (item.kind === "url" && typeof item.url === "string") {
        const saved = await invoke({
          deps: params.deps,
          name: "save-content-by-url",
          input: {
            url: item.url,
            title: item.title,
            description: item.description,
            html: item.html,
            includeHtml: item.includeHtml === true,
          },
        });
        const entity = asRecord(saved).entity as { id?: string };
        return {
          clientReferenceId,
          kind: "url",
          status: "saved",
          contentEntityId: entity?.id,
          contentEntity: entity,
        };
      }
      if (item.kind === "content_entity" && item.entity) {
        const saved = await invoke({
          deps: params.deps,
          name: "save-content-entity",
          input: { data: item.entity },
        });
        const entity = asRecord(saved).entity as { id?: string };
        return {
          clientReferenceId,
          kind: "content_entity",
          status: "saved",
          contentEntityId: entity?.id,
          contentEntity: entity,
        };
      }
      return {
        clientReferenceId,
        kind: typeof item.kind === "string" ? item.kind : "unknown",
        status: "failed",
        error: "Unsupported reference input",
      };
    }),
  );
  return { references: hydrated };
}

export async function executeActionWorkflow(
  request: ExecuteMemexActionInput,
  deps: FunctionHandlerDeps,
): Promise<ExecuteMemexActionOutput> {
  if (deps.userId) {
    await deps.mcpRuntimeWorkflow
      .touchXSyncActivity(deps.userId)
      .catch(() => undefined);
  }
  requireUserId(deps);
  const actionId = request.actionId as MemexActionId;
  getMemexAction(actionId);
  const input = asRecord(request.input);
  const complete = async (
    output: unknown,
  ): Promise<ExecuteMemexActionOutput> => ({
    status: "completed",
    actionId,
    output,
  });

  switch (actionId) {
    case "library.hydrate_references":
      if (
        Array.isArray(input.references) &&
        input.references.some((reference) => {
          const item = asRecord(reference);
          return item.kind === "url" || item.kind === "content_entity";
        })
      ) {
        return {
          status: "approval_required",
          actionId,
          approval: {
            operation: "save_references",
            references: input.references,
          },
        };
      }
      return complete(await executeHydrateReferences({ deps, input }));
    case "agent.request_input":
      return {
        status: "input_required",
        actionId,
        question: typeof input.question === "string" ? input.question : "",
        ...(typeof input.reason === "string" ? { reason: input.reason } : {}),
      };
    case "agent.threads.delete":
      return complete(
        await (
          await deps.agentRuntimeActionsWorkflow.createLogic(deps)
        ).deleteThread(getRequiredString(input.threadId, "threadId")),
      );
    case "library.save_url":
      return complete(
        await invoke({ deps, name: "save-content-by-url", input }),
      );
    case "library.save_entity":
      return complete(
        await invoke({ deps, name: "save-content-entity", input }),
      );
    case "annotations.create":
      return complete(
        await invoke({
          deps,
          name: "save-content-entity",
          input: buildCreateAnnotationSaveInput(input),
        }),
      );
    case "profile.update":
      return complete(
        await invoke({
          deps,
          name: "update-user-profile",
          input,
        }),
      );
    case "sharing.create_link":
      return complete(
        await invoke({
          deps,
          name: "ensure-shared-library-entry-link",
          input,
        }),
      );
    case "sharing.update_visited_link":
      return complete(
        await invoke({
          deps,
          name: "update-visited-shared-search-link-alias",
          input,
        }),
      );
    case "sharing.delete_visited_link":
      return complete(
        await invoke({
          deps,
          name: "delete-visited-shared-search-link",
          input,
        }),
      );
    default:
      return complete(await executeTagAndViewAction({ actionId, input, deps }));
  }
}
