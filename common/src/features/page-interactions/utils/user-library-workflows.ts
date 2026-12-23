import { Effect } from "effect";
import { retryProvisioningWrite } from "./retry-provisioning-write";
import {
  isUuidString,
  mapUserLibraryIdDeterministic,
} from "@app/common/features/core/utils/content/content-id-policy";

export type SaveUserLibraryEntryInput = {
  userId: string;
  contentEntityId: string;
  userLibraryId?: string;
  now?: number;
  chargeMicros?: number;
};

export interface UserLibraryEntryPersistence {
  findByContentId(params: {
    userId: string;
    contentEntityId: string;
  }): Promise<string | null>;
  create(params: {
    userId: string;
    userLibraryId: string;
    contentEntityId: string;
    now?: number;
    chargeMicros?: number;
  }): Promise<{ id: string; isNew: boolean }>;
}

function isUniqueViolationError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const maybeError = error as { code?: string; message?: string };
  return (
    maybeError.code === "23505" ||
    maybeError.message?.toLowerCase().includes("duplicate key") === true
  );
}

export async function saveUserLibraryEntryWorkflow(
  params: SaveUserLibraryEntryInput,
  persistence: UserLibraryEntryPersistence,
): Promise<{ libraryId: string; isNew: boolean }> {
  const requestedLibraryId = params.userLibraryId?.trim() || undefined;
  if (requestedLibraryId != null && !isUuidString(requestedLibraryId)) {
    throw new Error(`Invalid user library ID "${requestedLibraryId}"`);
  }

  const existingId = await persistence.findByContentId(params);
  if (existingId) return { libraryId: existingId, isNew: false };

  const userLibraryId =
    requestedLibraryId ??
    (await mapUserLibraryIdDeterministic({
      userId: params.userId,
      contentId: params.contentEntityId,
    }));

  try {
    const saved = await Effect.runPromise(
      retryProvisioningWrite(
        () =>
          persistence.create({
            userId: params.userId,
            userLibraryId,
            contentEntityId: params.contentEntityId,
            now: params.now,
            chargeMicros: params.chargeMicros,
          }),
        isUniqueViolationError,
      ),
    );
    return { libraryId: saved.id, isNew: saved.isNew };
  } catch (error) {
    if (!isUniqueViolationError(error)) throw error;
    const conflictingId = await persistence.findByContentId(params);
    if (!conflictingId) throw error;
    return { libraryId: conflictingId, isNew: false };
  }
}
