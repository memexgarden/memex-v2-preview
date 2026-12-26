import type {
  ContentEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";

export interface ContentEntityRelationshipRow {
  source_id: string;
  target_id: string;
  relationship_type?: string | null;
}

// The arguments of a storage operation after its first parameter, which is
// the database client or the dependency object.
export type OperationArgs<Operation> = Operation extends (
  db: never,
  ...args: infer Args
) => unknown
  ? Args
  : never;

// The workflow entrypoints that composePageInteractionsStorage attaches to
// the storage class.
export type WorkflowEntrypoints = {
  saveUserLibraryEntry: (params: {
    userId: string;
    contentEntityId: string;
    userLibraryId?: string;
    now?: number;
    chargeMicros?: number;
  }) => Promise<{ libraryId: string; isNew: boolean }>;
  saveUserLibraryReference: (params: {
    userId: string;
    sourceLibraryId: string;
    targetLibraryId: string;
    relationshipType?: "reference" | "reply" | "chunks" | "selector" | null;
    replaceExistingTargets?: boolean;
  }) => Promise<void>;
  upsertContentEntityRelationship: (params: {
    sourceContentId: string;
    targetContentId: string;
    relationshipType?: "reference" | "reply" | "chunks" | "selector" | null;
    replaceExistingTargets?: boolean;
  }) => Promise<void>;
  saveSelector: (params: {
    userId: string;
    selector: SelectorEntity;
  }) => Promise<void>;
  updateSelector: (params: {
    userId: string;
    selector: SelectorEntity;
    changedFields?: readonly string[];
  }) => Promise<void>;
  deleteAnnotationsForPage: (
    pageId: string,
    options: { user_id: string },
  ) => Promise<{ ids: string[] }>;
  deletePageEntityById: (
    pageId: string,
    options: { user_id: string },
  ) => Promise<void>;
  deleteAnnotationByContentId: (
    annotationId: string,
    options: { user_id: string },
  ) => Promise<void>;
  deleteSelectorByContentId: (
    selectorId: string,
    options: { user_id: string },
  ) => Promise<void>;
  saveContentEntity: (params: {
    data: ContentEntity;
    userId?: string;
    now?: number;
  }) => Promise<{ contentEntityId: string; isNew: boolean }>;
  addContentEntity: (params: {
    data: ContentEntity;
    userId?: string;
    now?: number;
  }) => Promise<{ contentEntityId: string; isNew: boolean }>;
  patchContentEntityMetadata: (params: {
    contentEntityId: string;
    patch: Record<string, unknown>;
  }) => Promise<void>;
};
