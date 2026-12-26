import { Effect } from "effect";
import {
  type ExecuteMemexActionInput,
  type ExecuteMemexActionOutput,
  type MemexActionId,
} from "@app/common/features/agent-actions/types";
import { getMemexAction } from "@app/common/features/core/utils/agent-actions/agent-action-discovery";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptSync } from "../../core/utils/attempt";
import {
  asRecord,
  invoke,
  requireUserId,
  buildCreateAnnotationSaveInput,
  getRequiredString,
} from "./action-input";
import { executeTagAndViewAction } from "./execute-tag-view-actions";

type WriteParams = {
  deps: FunctionHandlerDeps;
  input: Record<string, unknown>;
};

function hydrateReference(
  deps: FunctionHandlerDeps,
  reference: unknown,
): Effect.Effect<Record<string, unknown>, unknown> {
  const item = asRecord(reference);
  const clientReferenceId =
    typeof item.clientReferenceId === "string"
      ? item.clientReferenceId
      : crypto.randomUUID();
  if (item.kind === "content_id" && typeof item.contentId === "string") {
    const { contentId } = item;
    return invoke({
      deps,
      name: "get-content-entities",
      input: {
        contentIds: [contentId],
        includeHtml: item.includeHtml === true,
        includeTranscript: true,
      },
    }).pipe(
      Effect.flatMap((entities) =>
        attemptSync(() => {
          const [entity] = entities as Array<{ id?: string }>;
          return {
            clientReferenceId,
            kind: "content_id",
            status: "resolved",
            contentEntityId: entity?.id ?? contentId,
            contentEntity: entity,
          };
        }),
      ),
    );
  }
  const save =
    item.kind === "url" && typeof item.url === "string"
      ? {
          name: "save-content-by-url",
          input: {
            url: item.url,
            title: item.title,
            description: item.description,
            html: item.html,
            includeHtml: item.includeHtml === true,
          },
        }
      : item.kind === "content_entity" && item.entity
        ? { name: "save-content-entity", input: { data: item.entity } }
        : null;
  if (save) {
    return invoke({ deps, ...save }).pipe(
      Effect.map((saved) => {
        const entity = asRecord(saved).entity as { id?: string } | undefined;
        return {
          clientReferenceId,
          kind: item.kind,
          status: "saved",
          contentEntityId: entity?.id,
          contentEntity: entity,
        };
      }),
    );
  }
  return Effect.succeed({
    clientReferenceId,
    kind: typeof item.kind === "string" ? item.kind : "unknown",
    status: "failed",
    error: "Unsupported reference input",
  });
}

function deleteThread({
  deps,
  input,
}: WriteParams): Effect.Effect<{ deleted: boolean }, unknown> {
  return Effect.gen(function* () {
    const threadId = yield* attemptSync(() =>
      getRequiredString(input.threadId, "threadId"),
    );
    const result = yield* invoke({
      deps,
      name: "delete-content-entity",
      input: { kind: "chatThread", threadId },
    });
    const { deletedChatThreadContentIds } = asRecord(result);
    return {
      deleted:
        Array.isArray(deletedChatThreadContentIds) &&
        deletedChatThreadContentIds.length > 0,
    };
  });
}

function createNote({
  deps,
  input,
}: WriteParams): Effect.Effect<unknown, unknown> {
  return attemptSync(() => buildCreateAnnotationSaveInput(input)).pipe(
    Effect.flatMap((note) =>
      invoke({ deps, name: "save-content-entity", input: note }),
    ),
  );
}

function writeAction({
  actionId,
  input,
  deps,
}: WriteParams & { actionId: MemexActionId }): Effect.Effect<unknown, unknown> {
  switch (actionId) {
    case "agent.threads.delete":
      return deleteThread({ deps, input });
    case "library.save_url":
      return invoke({ deps, name: "save-content-by-url", input });
    case "library.save_entity":
      return invoke({ deps, name: "save-content-entity", input });
    case "notes.create":
      return createNote({ deps, input });
    case "profile.update":
      return invoke({ deps, name: "update-user-profile", input });
    case "sharing.create_link":
      return invoke({ deps, name: "ensure-shared-library-entry-link", input });
    case "sharing.update_visited_link":
      return invoke({
        deps,
        name: "update-visited-shared-search-link-alias",
        input,
      });
    case "sharing.delete_visited_link":
      return invoke({ deps, name: "delete-visited-shared-search-link", input });
    default:
      return executeTagAndViewAction({ actionId, input, deps });
  }
}

/**
 * Runs one action that can save data. The caller keeps it uninterruptible, so
 * each write that has started settles before the action answers.
 */
export function executeActionWorkflow(
  request: ExecuteMemexActionInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<ExecuteMemexActionOutput, unknown> {
  return Effect.gen(function* () {
    const { userId } = deps;
    if (userId) {
      yield* Effect.ignore(
        attempt(() => deps.mcpRuntimeWorkflow.touchXSyncActivity(userId)),
      );
    }
    yield* attemptSync(() => requireUserId(deps));
    const actionId = request.actionId as MemexActionId;
    yield* attemptSync(() => getMemexAction(actionId));
    const input = asRecord(request.input);

    if (actionId === "agent.request_input") {
      return {
        status: "input_required" as const,
        actionId,
        question: typeof input.question === "string" ? input.question : "",
        ...(typeof input.reason === "string" ? { reason: input.reason } : {}),
      };
    }
    if (actionId === "library.hydrate_references") {
      const references = Array.isArray(input.references)
        ? input.references
        : [];
      const savesReference = references.some((reference) => {
        const { kind } = asRecord(reference);
        return kind === "url" || kind === "content_entity";
      });
      if (savesReference) {
        return {
          status: "approval_required" as const,
          actionId,
          approval: { operation: "save_references", references },
        };
      }
      const hydrated = yield* Effect.forEach(
        references,
        (reference) => hydrateReference(deps, reference),
        { concurrency: "unbounded" },
      );
      return {
        status: "completed" as const,
        actionId,
        output: { references: hydrated },
      };
    }

    const output = yield* writeAction({ actionId, input, deps });
    return { status: "completed" as const, actionId, output };
  });
}
