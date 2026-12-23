import type { Content, JSONContent } from "@tiptap/react";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type {
  EditorCommandRequest,
  EditorOperation,
} from "@/features/dashboard/types";
import type { BaseGlobalUILogicType } from "@/features/core/live/ui/types";
import {
  createContentEntityResolverFromState,
  resolveContentEntityByAnyIdFromCache,
  type MemexContentEntityResolver,
} from "@/features/core/utils/content-entity-resolver";
import type {
  MemexEditorDependencies,
  MemexEditorLogicProps,
  MemexEditorState,
} from "../types";
import { countReferenceNodes } from "./reference-node-count";
import { convertContentForInputs } from "./editor-runtime-content";

export type InitialEditorDocumentCommand = {
  command: EditorCommandRequest;
  content: JSONContent;
  contentEntities?: ContentEntity[];
  bootstrappedOperations: EditorOperation[];
};

function getInitialEditorDocumentCommand(params: {
  globalLogic: BaseGlobalUILogicType;
  editorId: string;
}): InitialEditorDocumentCommand | null {
  const commands =
    params.globalLogic.getPendingEditorCommands?.(params.editorId) ?? [];
  const command = commands[0];
  const contentOperation = command?.operations.find(
    (operation) => operation.type === "setDocumentContent",
  );
  if (!command) return null;
  if (contentOperation?.type === "setDocumentContent") {
    return {
      command,
      content: contentOperation.content,
      contentEntities: contentOperation.contentEntities,
      bootstrappedOperations: [contentOperation],
    };
  }
  if (command.requireEmpty === true) return null;
  const inserts = command.operations.filter(
    (operation) => operation.type === "insertReference",
  );
  if (inserts.length === 0) return null;
  const contentEntities = inserts
    .map((operation) => operation.contentEntity)
    .filter((entity): entity is ContentEntity => entity != null);
  return {
    command,
    content: {
      type: "doc",
      content: [
        ...inserts.map((operation) => ({
          type: "memex-reference",
          attrs: {
            contentId: operation.contentEntityId,
            tag_id: operation.tagId,
            search_chunk_context: operation.searchChunkContext,
          },
        })),
        { type: "paragraph" },
      ],
    },
    contentEntities: contentEntities.length > 0 ? contentEntities : undefined,
    bootstrappedOperations: inserts,
  };
}

function createContentEntityResolverWithAdditionalEntities(params: {
  resolver: MemexContentEntityResolver;
  contentEntities?: ContentEntity[];
}): MemexContentEntityResolver {
  if (!params.contentEntities?.length) return params.resolver;
  const additionalEntities = Object.fromEntries(
    params.contentEntities.map((entity) => [entity.id, entity]),
  ) as Record<string, ContentEntity>;
  return {
    getContentEntitiesById: () => ({
      ...params.resolver.getContentEntitiesById(),
      ...additionalEntities,
    }),
    getReferencesByContentEntityId: () =>
      params.resolver.getReferencesByContentEntityId(),
    getReferencesForContentEntityId: (id) =>
      params.resolver.getReferencesForContentEntityId(id),
    resolveContentEntityByAnyId: <T extends ContentEntity = ContentEntity>(
      id?: string,
    ) =>
      resolveContentEntityByAnyIdFromCache<T>(additionalEntities, id) ??
      params.resolver.resolveContentEntityByAnyId<T>(id),
  };
}

type InitialEditorDocument = {
  command: InitialEditorDocumentCommand;
  contentEntityResolver: MemexContentEntityResolver;
  runtimeContent: Content;
};

/**
 * The first document of an editor that a queued command opens, with the
 * entities that the command brings. The editor shows it before it runs commands.
 */
export function readInitialEditorDocument({
  deps,
  inputs,
}: {
  deps: Pick<MemexEditorDependencies, "globalLogic"> & {
    services: Pick<MemexEditorDependencies["services"], "runtimeConfig">;
  };
  inputs: MemexEditorLogicProps;
}): InitialEditorDocument | null {
  const command = getInitialEditorDocumentCommand({
    globalLogic: deps.globalLogic,
    editorId: inputs.editorId,
  });
  if (!command) return null;
  const contentEntityResolver =
    createContentEntityResolverWithAdditionalEntities({
      resolver:
        inputs.contentEntityResolver ??
        createContentEntityResolverFromState(() => deps.globalLogic.state),
      contentEntities: command.contentEntities,
    });
  return {
    command,
    contentEntityResolver,
    runtimeContent: convertContentForInputs({
      content: command.content,
      inputs,
      deps,
      contentEntityResolver,
    }),
  };
}

export const createInitialEditorState = ({
  deps,
  inputs,
  initialDocument,
}: {
  deps: Pick<MemexEditorDependencies, "globalLogic">;
  inputs: Pick<MemexEditorLogicProps, "content" | "editorId">;
  initialDocument: InitialEditorDocument | null;
}): MemexEditorState => ({
  bootstrapEditorState: "pristine",
  bootstrapEditorError: null,
  isEditorReady: false,
  pendingEdits: false,
  initialContent: initialDocument?.runtimeContent ?? inputs.content,
  mentionState: null,
  tagPickerState: null,
  isInitialCommandBootstrapComplete:
    deps.globalLogic.hasPendingEditorCommands?.(inputs.editorId) !== true,
  isInitialDocumentPaintReady:
    countReferenceNodes(initialDocument?.runtimeContent as JSONContent) === 0,
});
