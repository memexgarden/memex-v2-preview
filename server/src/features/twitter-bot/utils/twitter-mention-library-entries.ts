import { Clock, Effect, Result } from "effect";
import type { ProcessTwitterMentionDeps } from "../logic/types";
import { call, callWrite } from "./bot-effects";

const LIBRARY_SAVE_LIMIT_MS = 15_000;
const LIBRARY_SAVE_RETRY_DELAY_MS = 100;

type LibraryStorageDeps = Pick<ProcessTwitterMentionDeps, "storage">;
type LibraryAttachDeps = Pick<
  ProcessTwitterMentionDeps,
  "storage" | "services" | "syncSearchContentUserIds"
>;

function syncTargetTweetSearchUserIds(params: {
  deps: Pick<
    ProcessTwitterMentionDeps,
    "services" | "syncSearchContentUserIds"
  >;
  userId: string;
  contentEntityId: string;
}): Effect.Effect<void, unknown> {
  return params.deps.syncSearchContentUserIds(params.contentEntityId).pipe(
    Effect.tapError((error) =>
      Effect.sync(() =>
        params.deps.services.backendSentry.captureException(error, {
          context: "twitter-bot:attach-target-tweet:qdrant-sync",
          extras: {
            userId: params.userId,
            contentId: params.contentEntityId,
          },
        }),
      ),
    ),
    Effect.uninterruptible,
  );
}

function saveTargetTweetLibraryEntryWithRetry(params: {
  deps: LibraryStorageDeps;
  userId: string;
  contentEntityId: string;
}): Effect.Effect<{ libraryId: string }, unknown> {
  const { userId, contentEntityId } = params;
  const { pageInteractions, twitterBot } = params.deps.storage;
  return Effect.gen(function* () {
    const retryUntil = (yield* Clock.currentTimeMillis) + LIBRARY_SAVE_LIMIT_MS;

    while (true) {
      const saved = yield* Effect.result(
        callWrite(() =>
          pageInteractions.saveUserLibraryEntry({ userId, contentEntityId }),
        ),
      );
      if (Result.isSuccess(saved)) {
        return { libraryId: saved.success.libraryId };
      }

      const existingLibraryRow = yield* twitterBot.findUserLibraryEntry({
        userId,
        contentEntityId,
      });
      if (existingLibraryRow?.id) {
        return { libraryId: existingLibraryRow.id };
      }

      yield* Effect.sleep(LIBRARY_SAVE_RETRY_DELAY_MS);
      if ((yield* Clock.currentTimeMillis) >= retryUntil) {
        return yield* Effect.fail(
          saved.failure instanceof Error
            ? saved.failure
            : new Error("Failed to attach target tweet content entity to user"),
        );
      }
    }
  });
}

export function attachTargetTweetContentEntityToUserWithRetry(params: {
  deps: LibraryAttachDeps;
  userId: string;
  contentEntityId: string;
}): Effect.Effect<{ libraryId: string }, unknown> {
  return saveTargetTweetLibraryEntryWithRetry(params).pipe(
    Effect.tap(() => syncTargetTweetSearchUserIds(params)),
  );
}

function resolveExistingUserLibraryId(params: {
  deps: LibraryStorageDeps;
  userId: string;
  contentEntityId: string;
  preferredLibraryId?: string | null;
}): Effect.Effect<string | null, unknown> {
  return Effect.gen(function* () {
    const preferredLibraryId = params.preferredLibraryId?.trim();
    if (preferredLibraryId) {
      const existingPreferredRow =
        yield* params.deps.storage.twitterBot.findUserLibraryEntry({
          userId: params.userId,
          libraryId: preferredLibraryId,
        });
      if (existingPreferredRow?.id) {
        return existingPreferredRow.id;
      }
    }

    return (
      (yield* call(() =>
        params.deps.storage.pageInteractions.findLibraryEntryId(
          params.contentEntityId,
          params.userId,
        ),
      )) ?? null
    );
  });
}

export function ensureValidUserLibraryId(params: {
  deps: LibraryAttachDeps;
  userId: string;
  contentEntityId: string;
  preferredLibraryId?: string | null;
}): Effect.Effect<string | null, unknown> {
  return Effect.gen(function* () {
    const existingLibraryId = yield* resolveExistingUserLibraryId(params);
    if (existingLibraryId) {
      return existingLibraryId;
    }

    const attachedLibrary = yield* saveTargetTweetLibraryEntryWithRetry(
      params,
    ).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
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
        }),
      ),
    );
    if (!attachedLibrary) {
      return null;
    }

    yield* syncTargetTweetSearchUserIds(params);
    return attachedLibrary.libraryId;
  });
}
