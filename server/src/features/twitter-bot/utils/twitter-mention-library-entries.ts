import type { ProcessTwitterMentionDeps } from "../logic/types";

type LibraryStorageDeps = Pick<ProcessTwitterMentionDeps, "storage">;
type LibraryAttachDeps = Pick<
  ProcessTwitterMentionDeps,
  "storage" | "services" | "syncSearchContentUserIds"
>;

async function syncTargetTweetSearchUserIds(params: {
  deps: Pick<
    ProcessTwitterMentionDeps,
    "services" | "syncSearchContentUserIds"
  >;
  userId: string;
  contentEntityId: string;
}): Promise<void> {
  try {
    await params.deps.syncSearchContentUserIds(params.contentEntityId);
  } catch (error) {
    params.deps.services.backendSentry.captureException(error, {
      context: "twitter-bot:attach-target-tweet:qdrant-sync",
      extras: {
        userId: params.userId,
        contentId: params.contentEntityId,
      },
    });
    throw error;
  }
}

async function attachTargetTweetContentEntityToUser(params: {
  deps: LibraryStorageDeps;
  userId: string;
  contentEntityId: string;
}): Promise<{ libraryId: string }> {
  const { libraryId } =
    await params.deps.storage.pageInteractions.saveUserLibraryEntry({
      userId: params.userId,
      contentEntityId: params.contentEntityId,
    });

  return {
    libraryId,
  };
}

async function saveTargetTweetLibraryEntryWithRetry(params: {
  deps: LibraryStorageDeps;
  userId: string;
  contentEntityId: string;
}): Promise<{ libraryId: string }> {
  const retryUntil = Date.now() + 15_000;
  let lastError: unknown = null;

  while (Date.now() < retryUntil) {
    try {
      return await attachTargetTweetContentEntityToUser(params);
    } catch (error) {
      lastError = error;
      const existingLibraryRow =
        await params.deps.storage.twitterBot.findUserLibraryEntry({
          userId: params.userId,
          contentEntityId: params.contentEntityId,
        });
      if (existingLibraryRow?.id) {
        return {
          libraryId: existingLibraryRow.id,
        };
      }

      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Failed to attach target tweet content entity to user");
}

export async function attachTargetTweetContentEntityToUserWithRetry(params: {
  deps: LibraryAttachDeps;
  userId: string;
  contentEntityId: string;
}): Promise<{ libraryId: string }> {
  const attached = await saveTargetTweetLibraryEntryWithRetry(params);
  await syncTargetTweetSearchUserIds(params);
  return attached;
}

async function resolveExistingUserLibraryId(params: {
  deps: LibraryStorageDeps;
  userId: string;
  contentEntityId: string;
  preferredLibraryId?: string | null;
}): Promise<string | null> {
  const preferredLibraryId = params.preferredLibraryId?.trim();
  if (preferredLibraryId) {
    const existingPreferredRow =
      await params.deps.storage.twitterBot.findUserLibraryEntry({
        userId: params.userId,
        libraryId: preferredLibraryId,
      });
    if (existingPreferredRow?.id) {
      return existingPreferredRow.id;
    }
  }

  return (
    (await params.deps.storage.pageInteractions.findLibraryEntryId(
      params.contentEntityId,
      params.userId,
    )) ?? null
  );
}

export async function ensureValidUserLibraryId(params: {
  deps: LibraryAttachDeps;
  userId: string;
  contentEntityId: string;
  preferredLibraryId?: string | null;
}): Promise<string | null> {
  const existingLibraryId = await resolveExistingUserLibraryId({
    deps: params.deps,
    userId: params.userId,
    contentEntityId: params.contentEntityId,
    preferredLibraryId: params.preferredLibraryId,
  });
  if (existingLibraryId) {
    return existingLibraryId;
  }

  let attachedLibrary: { libraryId: string };
  try {
    attachedLibrary = await saveTargetTweetLibraryEntryWithRetry({
      deps: params.deps,
      userId: params.userId,
      contentEntityId: params.contentEntityId,
    });
  } catch (error) {
    params.deps.services.logger.warn(
      "Failed to ensure target user library ownership",
      {
        userId: params.userId,
        contentEntityId: params.contentEntityId,
        preferredLibraryId: params.preferredLibraryId ?? null,
        error,
      },
    );
    return null;
  }

  await syncTargetTweetSearchUserIds({
    deps: params.deps,
    userId: params.userId,
    contentEntityId: params.contentEntityId,
  });
  return attachedLibrary.libraryId;
}
