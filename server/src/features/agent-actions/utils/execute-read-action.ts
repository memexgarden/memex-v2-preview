import { Effect } from "effect";
import type {
  ExecuteMemexActionInput,
  ExecuteMemexActionOutput,
  MemexActionId,
} from "@app/common/features/agent-actions/types";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import { getMemexAction } from "@app/common/features/core/utils/agent-actions/agent-action-discovery";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt } from "../../core/utils/attempt";
import {
  asRecord,
  getOptionalBoolean,
  getOptionalFiniteNumber,
  getOptionalString,
  getRequiredString,
  invokeRead,
  requireUserId,
} from "./action-input";
import { listAvailableTags } from "./tags";

type ReadParams = {
  deps: FunctionHandlerDeps;
  input: Record<string, unknown>;
};

function getContentId(input: Record<string, unknown>): string {
  return getRequiredString(
    input.contentId ?? input.contentEntityId,
    "contentId",
  );
}

function getSingleContentEntity({
  deps,
  input,
  include,
}: ReadParams & {
  include?: { includeHtml: true } | { includeTranscript: true };
}): Effect.Effect<Record<string, unknown> | null, unknown> {
  return invokeRead({
    deps,
    name: "get-content-entities",
    input: { contentIds: [getContentId(input)], ...include },
  }).pipe(
    Effect.map((entities) =>
      Array.isArray(entities) && entities.length > 0
        ? asRecord(entities[0])
        : null,
    ),
  );
}

function getContentReferences({
  deps,
  input,
}: ReadParams): Effect.Effect<Record<string, unknown>, unknown> {
  return invokeRead({
    deps,
    name: "get-references-for-content-id",
    input: { ...input, contentId: getContentId(input) },
  }).pipe(Effect.map(asRecord));
}

/** The tags of the item itself, not those of its notes. */
function listContentTags({
  deps,
  input,
}: ReadParams): Effect.Effect<{ tags: TagEntity[] }, unknown> {
  const options = { user_id: requireUserId(deps) };
  return getSingleContentEntity({ deps, input }).pipe(
    Effect.flatMap((entity) =>
      attempt(() =>
        deps.storage.pageInteractions.getTagEntities(
          Array.isArray(entity?.tag_ids) ? entity.tag_ids : [],
          options,
        ),
      ),
    ),
    Effect.map((tags) => ({ tags })),
  );
}

function searchLibrary({
  deps,
  input,
  label,
}: ReadParams & { label: string }): Effect.Effect<unknown, unknown> {
  return invokeRead({ deps, name: "search-content", input }).pipe(
    Effect.flatMap((result) => {
      const { error } = asRecord(result);
      return typeof error === "string" && error.trim()
        ? Effect.fail(new Error(`${label} failed: ${error.trim()}`))
        : Effect.succeed(result);
    }),
  );
}

function searchLibraryMultiple({
  deps,
  input,
}: ReadParams): Effect.Effect<unknown, unknown> {
  const queries = Array.isArray(input.queries) ? input.queries : [];
  getRequiredString(input.iterationReason, "iterationReason");
  if (queries.length < 2 || queries.length > 6) {
    throw new Error(
      "library.multi_search requires between 2 and 6 queries per iteration",
    );
  }
  const queryInputs = queries.map((query, index) => {
    const queryInput = typeof query === "string" ? { query } : asRecord(query);
    getRequiredString(queryInput.query, `queries[${index}].query`);
    return queryInput;
  });
  const queryKeys = queryInputs.map((query) =>
    JSON.stringify({
      ...query,
      query: (query.query as string).trim().toLowerCase(),
    }),
  );
  if (new Set(queryKeys).size !== queryKeys.length) {
    throw new Error(
      "library.multi_search requires distinct queries per iteration",
    );
  }
  return Effect.forEach(
    queryInputs,
    (queryInput, index) => {
      const query = {
        ...queryInput,
        responseMode: "lightweight",
        includeNotes: false,
        includeChunkContext: false,
      };
      return searchLibrary({
        deps,
        input: query,
        label: `library.multi_search query ${index + 1}`,
      }).pipe(Effect.map((result) => ({ query, result })));
    },
    { concurrency: "unbounded" },
  );
}

function inspectContents({
  deps,
  input,
}: ReadParams): Effect.Effect<unknown, unknown> {
  const contentIds = Array.isArray(input.contentIds)
    ? input.contentIds.filter(
        (contentId): contentId is string =>
          typeof contentId === "string" && contentId.trim().length > 0,
      )
    : [];
  if (contentIds.length === 0) {
    throw new Error("library.inspect_contents requires one or more contentIds");
  }
  return invokeRead({
    deps,
    name: "get-agent-reference-context",
    input: { contentIds },
  }).pipe(
    Effect.flatMap((context) => {
      const { sources, annotations } = asRecord(context);
      return Array.isArray(sources) &&
        sources.length > 0 &&
        Array.isArray(annotations)
        ? Effect.succeed({ sources, annotations })
        : Effect.fail(
            new Error(
              "library.inspect_contents could not load complete stored content",
            ),
          );
    }),
  );
}

function listThreads({
  deps,
  input,
}: ReadParams): Effect.Effect<unknown, unknown> {
  const offset =
    typeof input.cursor === "string" && /^\d+$/.test(input.cursor)
      ? Number(input.cursor)
      : 0;
  const limit = getOptionalFiniteNumber(input.limit, "limit") ?? 100;
  const options = {
    query: getOptionalString(input.query, "query"),
    referenceContentEntityId: getOptionalString(
      input.referenceContentEntityId,
      "referenceContentEntityId",
    ),
    viewIds: Array.isArray(input.viewIds)
      ? input.viewIds.filter((id): id is string => typeof id === "string")
      : undefined,
    offset,
    limit,
  };
  return threadActions(deps).pipe(
    Effect.flatMap((actions) => actions.listThreads(options)),
    Effect.map((threads) => ({
      threads,
      nextCursor: threads.length === limit ? String(offset + limit) : null,
    })),
  );
}

function threadActions(deps: FunctionHandlerDeps) {
  return Effect.tryPromise({
    try: async () => deps.agentRuntimeActionsWorkflow.createLogic(deps),
    catch: (error) => error,
  });
}

function getSavedContentByUrl({
  deps,
  input,
}: ReadParams): Effect.Effect<unknown, unknown> {
  const params = {
    url: getRequiredString(input.url, "url"),
    userId: requireUserId(deps),
  };
  return attempt(() => deps.savedContentByUrlWorkflow.createLogic(deps)).pipe(
    Effect.flatMap((savedContent) => savedContent.find(params)),
  );
}

/** Checks the input at once. The caller turns a thrown input error into a failure. */
function readAction({
  actionId,
  input,
  deps,
}: ReadParams & { actionId: MemexActionId }): Effect.Effect<unknown, unknown> {
  switch (actionId) {
    case "library.multi_search":
      return searchLibraryMultiple({ deps, input });
    case "library.search":
      return searchLibrary({ deps, input, label: "library.search" });
    case "library.get_saved_content_by_url":
      getOptionalBoolean(
        input.includePersonalAnnotations,
        "includePersonalAnnotations",
      );
      getOptionalBoolean(
        input.includeSharedAnnotations,
        "includeSharedAnnotations",
      );
      return getSavedContentByUrl({ deps, input });
    case "library.inspect_contents":
      return inspectContents({ deps, input });
    case "library.get_entities":
      return invokeRead({
        deps,
        name: "get-content-entities",
        input: { includeTranscript: true, ...input },
      });
    case "library.get_html":
    case "library.get_pdf_document":
      return getSingleContentEntity({
        deps,
        input,
        include: { includeHtml: true },
      });
    case "library.get_transcript":
      return getSingleContentEntity({
        deps,
        input,
        include: { includeTranscript: true },
      });
    case "library.search_pdf":
      return invokeRead({ deps, name: "get-pdf-search-snippets", input });
    case "library.list_content_tags":
      return listContentTags({ deps, input });
    case "notes.list_for_content":
      return getContentReferences({ deps, input }).pipe(
        Effect.map((references) => ({
          annotations: (Array.isArray(references.contentEntities)
            ? references.contentEntities
            : []
          ).filter((entity) => asRecord(entity).type === "annotation"),
          tagEntities: Array.isArray(references.tagEntities)
            ? references.tagEntities
            : [],
          sharedNoteSources: Array.isArray(references.sharedNoteSources)
            ? references.sharedNoteSources
            : [],
          relationshipCountsByContentEntityId:
            references.relationshipCountsByContentEntityId ?? {},
          referencesByContentEntityId:
            references.referencesByContentEntityId ?? {},
        })),
      );
    case "agent.threads.list":
      return listThreads({ deps, input });
    case "agent.threads.get": {
      const threadId = getRequiredString(input.threadId, "threadId");
      return threadActions(deps).pipe(
        Effect.flatMap((actions) => actions.getThread(threadId)),
      );
    }
    case "agent.threads.list_references": {
      const threadId = getRequiredString(input.threadId, "threadId");
      return threadActions(deps).pipe(
        Effect.flatMap((actions) => actions.listThreadReferences(threadId)),
      );
    }
    case "profile.get":
      return invokeRead({
        deps,
        name: "get-user-profiles-by-ids",
        input: { userIds: [requireUserId(deps)] },
      });
    case "sharing.list_links":
      return invokeRead({
        deps,
        name: "list-shared-library-entry-links",
        input,
      });
    case "tags.search":
      return listAvailableTags(input, deps);
    case "views.get":
      return invokeRead({ deps, name: "get-view", input });
    case "views.list":
      return invokeRead({ deps, name: "list-views", input });
    default:
      throw new Error(`Action ${actionId} is not a read action`);
  }
}

/** Runs one read action. An interruption stops it before its next step. */
export function executeReadActionWorkflow(
  request: ExecuteMemexActionInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<ExecuteMemexActionOutput, unknown> {
  return Effect.gen(function* () {
    const { userId } = deps;
    if (userId) {
      yield* Effect.ignore(
        Effect.tryPromise({
          try: () => deps.mcpRuntimeWorkflow.touchXSyncActivity(userId),
          catch: (error) => error,
        }),
      );
    }
    const actionId = request.actionId as MemexActionId;
    const read = yield* Effect.try({
      try: () => {
        requireUserId(deps);
        getMemexAction(actionId);
        return readAction({ actionId, input: asRecord(request.input), deps });
      },
      catch: (error) => error,
    });
    const output = yield* read;
    return { status: "completed" as const, actionId, output };
  });
}
