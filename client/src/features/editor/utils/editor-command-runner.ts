import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type {
  EditorCommandPostAction,
  EditorCommandRequest,
  EditorConfirmEditOptions,
  EditorOperation,
} from "@/features/dashboard/types";
import { withLocalReferenceDisplayTitleFallback } from "./reference-display-title";

export interface EditorCommandActions {
  addContentEntitiesToCache(entities: ContentEntity[]): void;
  setActiveEditorId(editorId: string): void;
}

type EditorCommandRunnerEditor = {
  focus: (force?: boolean) => void;
  focusWithoutHostScroll: (force?: boolean) => void;
  focusEndWithoutHostScroll: (force?: boolean) => void;
  setContent: (content: EditorOperationDocumentContent) => void;
  appendContent: (content: string) => void;
  addMention: (mention: {
    contentId: string;
    tagId?: string;
    searchChunkContext?: string;
  }) => void;
  clearContent: () => void;
  confirmEdit: (options?: EditorConfirmEditOptions) => void;
  isEmpty: () => boolean;
};

type EditorOperationDocumentContent = Extract<
  EditorOperation,
  { type: "setDocumentContent" }
>["content"];

function cacheOperationContentEntity(
  actions: Pick<EditorCommandActions, "addContentEntitiesToCache">,
  operation: EditorOperation,
) {
  if (operation.type === "insertReference" && operation.contentEntity) {
    actions.addContentEntitiesToCache([
      withLocalReferenceDisplayTitleFallback(operation.contentEntity),
    ]);
  }

  if (
    operation.type === "setDocumentContent" &&
    operation.contentEntities?.length
  ) {
    actions.addContentEntitiesToCache(
      operation.contentEntities.map((contentEntity) =>
        withLocalReferenceDisplayTitleFallback(contentEntity),
      ),
    );
  }
}

function executePostAction(params: {
  postAction: EditorCommandPostAction;
  editorId: string;
  actions: EditorCommandActions;
  events: {
    emit: (event: ExtUIEvent) => Promise<void>;
  };
}): Effect.Effect<void, unknown> {
  if (params.postAction.type !== "sendAgentChatMessage") {
    return Effect.void;
  }

  const event = {
    type: "sendAgentChatMessage",
    bypassAuthGate: params.postAction.bypassAuthGate,
    bypassClientActionGate: params.postAction.bypassClientActionGate,
    providerRuntimeConnectionId: params.postAction.providerRuntimeConnectionId,
  } as const;

  return Effect.tryPromise({
    try: () => {
      params.actions.setActiveEditorId(params.editorId);
      return params.events.emit(event);
    },
    catch: (error) => error,
  });
}

interface EditorCommandRun {
  logger: LoggerServiceInterface;
  request: EditorCommandRequest;
  editorId: string;
  actions: EditorCommandActions;
  editor: EditorCommandRunnerEditor;
  events: {
    emit: (event: ExtUIEvent) => Promise<void>;
  };
}

/** Returns false when the editor must be empty and is not. */
function runEditorOperations(params: EditorCommandRun): boolean {
  if (params.request.requireEmpty === true && !params.editor.isEmpty()) {
    if (
      (
        globalThis as typeof globalThis & {
          __MEMEX_DEBUG_ASK_AI?: boolean;
        }
      ).__MEMEX_DEBUG_ASK_AI === true ||
      globalThis.localStorage?.getItem("__MEMEX_DEBUG_ASK_AI") === "true"
    ) {
      params.logger.debug(
        "[AskAI][editor-command-runner] requireEmptyBlocked",
        {
          editorId: params.editorId,
          operationTypes: params.request.operations.map(({ type }) => type),
        },
      );
    }
    return false;
  }

  if (
    (
      globalThis as typeof globalThis & {
        __MEMEX_DEBUG_ASK_AI?: boolean;
      }
    ).__MEMEX_DEBUG_ASK_AI === true ||
    globalThis.localStorage?.getItem("__MEMEX_DEBUG_ASK_AI") === "true"
  ) {
    params.logger.debug("[AskAI][editor-command-runner] execute:start", {
      editorId: params.editorId,
      operationTypes: params.request.operations.map(({ type }) => type),
      isEditorEmptyBefore: params.editor.isEmpty(),
    });
  }

  params.actions.setActiveEditorId(params.editorId);

  for (const operation of params.request.operations) {
    cacheOperationContentEntity(params.actions, operation);

    if (operation.type === "focus") {
      const mode = operation.mode ?? "focusWithoutHostScroll";
      if (mode === "focus") {
        params.editor.focus(operation.force);
      } else if (mode === "focusEndWithoutHostScroll") {
        params.editor.focusEndWithoutHostScroll(operation.force);
      } else {
        params.editor.focusWithoutHostScroll(operation.force);
      }
      continue;
    }

    if (operation.type === "appendHtml") {
      params.editor.appendContent(operation.html);
      continue;
    }

    if (operation.type === "setDocumentContent") {
      params.editor.setContent(operation.content);
      continue;
    }

    if (operation.type === "insertReference") {
      params.editor.addMention({
        contentId: operation.contentEntityId,
        tagId: operation.tagId,
        searchChunkContext: operation.searchChunkContext,
      });
      continue;
    }

    if (operation.type === "clearContent") {
      params.editor.clearContent();
      continue;
    }

    params.editor.confirmEdit(operation.options);
  }

  return true;
}

export function executeEditorCommandRequest(
  params: EditorCommandRun,
): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    const didRun = yield* Effect.try({
      try: () => runEditorOperations(params),
      catch: (error) => error,
    });
    if (didRun && params.request.postAction) {
      yield* executePostAction({
        ...params,
        postAction: params.request.postAction,
      });
    }
    return didRun;
  });
}
