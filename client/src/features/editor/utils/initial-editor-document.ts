import type { JSONContent } from "@tiptap/react";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type {
  EditorCommandRequest,
  EditorOperation,
} from "@/features/dashboard/types";
import type { BaseGlobalUILogicType } from "@/ui-scripts/types";
import {
  resolveContentEntityByAnyIdFromCache,
  type MemexContentEntityResolver,
} from "../content-entity-resolver";

export type InitialEditorDocumentCommand = {
  command: EditorCommandRequest;
  content: JSONContent;
  contentEntities?: ContentEntity[];
  bootstrappedOperations: EditorOperation[];
};

export function getInitialEditorDocumentCommand(params: {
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

export function createContentEntityResolverWithAdditionalEntities(params: {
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
