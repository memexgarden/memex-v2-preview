import { Effect } from "effect";
import { retryProvisioningWrite } from "./retry-provisioning-write";

export type ContentEntityRelationshipType =
  "reference" | "reply" | "chunks" | "selector" | null;

export type ContentEntityRelationshipInput = {
  sourceContentId: string;
  targetContentId: string;
  relationshipType?: ContentEntityRelationshipType;
  replaceExistingTargets?: boolean;
};

export interface ContentEntityRelationshipPersistence {
  resolveContentEntityIdForUser(params: {
    userId: string;
    idOrContentId: string;
  }): Promise<string | undefined>;
  upsertRelationship(params: ContentEntityRelationshipInput): Promise<void>;
}

export async function upsertContentEntityRelationshipWorkflow(
  params: ContentEntityRelationshipInput,
  persistence: ContentEntityRelationshipPersistence,
): Promise<void> {
  await persistence.upsertRelationship(params);
}

export async function saveUserLibraryReferenceWorkflow(
  params: {
    userId: string;
    sourceLibraryId: string;
    targetLibraryId: string;
    relationshipType?: ContentEntityRelationshipType;
    replaceExistingTargets?: boolean;
  },
  persistence: ContentEntityRelationshipPersistence,
): Promise<void> {
  const [sourceContentId, targetContentId] = await Promise.all([
    persistence.resolveContentEntityIdForUser({
      userId: params.userId,
      idOrContentId: params.sourceLibraryId,
    }),
    persistence.resolveContentEntityIdForUser({
      userId: params.userId,
      idOrContentId: params.targetLibraryId,
    }),
  ]);
  if (!sourceContentId) {
    throw new Error(
      `Failed to resolve source content entity id for "${params.sourceLibraryId}"`,
    );
  }
  if (!targetContentId) {
    throw new Error(
      `Failed to resolve target content entity id for "${params.targetLibraryId}"`,
    );
  }

  const relationship = {
    sourceContentId,
    targetContentId,
    relationshipType: params.relationshipType,
    replaceExistingTargets: params.replaceExistingTargets,
  };
  try {
    await Effect.runPromise(
      retryProvisioningWrite(() =>
        persistence.upsertRelationship(relationship),
      ),
    );
  } catch (error) {
    console.error("Failed to create user library reference:", error);
    throw error;
  }
}
