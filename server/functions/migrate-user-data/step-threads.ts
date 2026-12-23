import type { WrapperDeps } from "../_shared/wrapper.ts";
import type { FirestoreClientLike } from "./firestore-client.ts";
import { normalizePotentialImageLegacyReferenceId } from "./legacy-images.ts";
import { resolveLibraryIdsForLegacyEntries } from "./legacy-library-lookup.ts";
import { addWarningToState, advancePhase } from "./migration-state.ts";
import {
  buildThreadReferenceLookupEntries,
  collectThreadMessageInputs,
  sortThreadMessages,
} from "./thread-message-inputs.ts";
import { persistThreadRows } from "./thread-persistence.ts";
import {
  resolvePageSegmentExternalIds,
  resolveSelectorLibraryIds,
  resolveThreadIds,
} from "./thread-reference-resolution.ts";
import {
  type ThreadRowAccumulator,
  createThreadRowAccumulator,
} from "./thread-row-accumulator.ts";
import {
  appendMessageReferenceRows,
  appendSelectorRows,
  appendThreadEntityRows,
  appendUnsavedTargetRows,
  buildCleanedThreadMessages,
} from "./thread-row-builders.ts";
import { shouldIncludeDocByWindow, toIso } from "./time-window.ts";
import type { FirestoreDoc, MigrationState } from "./types.ts";
import { serializeErrorForState } from "./value-normalization.ts";

async function processThreadDoc(input: {
  deps: WrapperDeps;
  firestore: FirestoreClientLike;
  state: MigrationState;
  userId: string;
  threadDoc: FirestoreDoc;
  messagesDocs: FirestoreDoc[] | null;
  acc: ThreadRowAccumulator;
}): Promise<void> {
  const {
    deps,
    firestore,
    state,
    userId,
    threadDoc,
    messagesDocs: prefetchedMessagesDocs,
    acc,
  } = input;
  const threadData = threadDoc.data;
  let messagesDocs = prefetchedMessagesDocs;
  const { threadContentId, threadLibraryId } = await resolveThreadIds({
    deps,
    userId,
    threadDoc,
  });

  if (!messagesDocs) {
    messagesDocs = await firestore.listCollectionDocs(
      `users/${state.legacyFirebaseUid}/aiChatThreads/${threadDoc.id}/messages`,
    );
  }
  const sortedMessages = sortThreadMessages(messagesDocs);
  acc.messageCountByThreadId.set(threadDoc.id, sortedMessages.length);

  const inputs = collectThreadMessageInputs({
    state,
    threadDoc,
    sortedMessages,
  });

  const linkedLegacyContentId =
    normalizePotentialImageLegacyReferenceId(threadData.contentId) ||
    normalizePotentialImageLegacyReferenceId(threadData.content_id) ||
    null;
  const selectorIds = [
    ...new Set(
      inputs.allSelectors
        .map((entry) => entry.selectorId)
        .filter((selectorId) => selectorId.trim() !== ""),
    ),
  ];
  const referenceLookupEntries = await buildThreadReferenceLookupEntries({
    userId,
    selectorIds,
    inputs,
    linkedLegacyContentId,
  });
  const resolvedLibraryIdsByLegacy = await resolveLibraryIdsForLegacyEntries(
    deps,
    userId,
    referenceLookupEntries,
  );
  const {
    selectorLibraryIdBySelectorId,
    selectorLibraryIdBySelectorContentId,
  } = await resolveSelectorLibraryIds({
    userId,
    selectorIds,
    resolvedLibraryIdsByLegacy,
  });
  const pageSegmentExternalIds = await resolvePageSegmentExternalIds({
    deps,
    userId,
    pageSegmentContentIds: inputs.pageSegmentContentIds,
  });

  const threadCreatedAt = toIso(threadData.createdAt, threadDoc.createTime);
  const threadUpdatedAt = toIso(threadData.updatedAt, threadDoc.updateTime);

  // -- Step 1: Build rows for unsaved content targets --
  await appendUnsavedTargetRows({
    userId,
    threadDoc,
    threadLibraryId,
    allUnsavedReferences: inputs.allUnsavedReferences,
    resolvedLibraryIdsByLegacy,
    acc,
  });

  await appendSelectorRows({
    state,
    userId,
    threadDoc,
    threadLibraryId,
    threadCreatedAt,
    threadUpdatedAt,
    allSelectors: inputs.allSelectors,
    selectorLibraryIdBySelectorId,
    selectorLibraryIdBySelectorContentId,
    pageSegmentExternalIds,
    resolvedLibraryIdsByLegacy,
    acc,
  });

  appendMessageReferenceRows({
    state,
    threadDoc,
    threadLibraryId,
    inputs,
    resolvedLibraryIdsByLegacy,
    acc,
  });

  // -- Step 4: Build cleaned messages (strip selectors + llmReferences) --
  const messages = await buildCleanedThreadMessages({
    userId,
    sortedMessages,
    resolvedLibraryIdsByLegacy,
  });

  // -- Step 5: Build thread content entity --
  appendThreadEntityRows({
    state,
    userId,
    threadDoc,
    threadContentId,
    threadLibraryId,
    threadCreatedAt,
    threadUpdatedAt,
    linkedLegacyContentId,
    messages,
    resolvedLibraryIdsByLegacy,
    acc,
  });
}

export async function stepThreadsPhase(
  deps: WrapperDeps,
  firestore: FirestoreClientLike,
  state: MigrationState,
  userId: string,
  pageSize: number,
): Promise<void> {
  const page = await firestore.listCollectionDocsPage(
    `users/${state.legacyFirebaseUid}/aiChatThreads`,
    {
      pageSize,
      pageToken: state.cursors?.threads ?? null,
    },
  );
  const acc = createThreadRowAccumulator();
  let migratedThreadCount = 0;

  for (const threadDoc of page.docs) {
    try {
      let messagesDocs: Awaited<
        ReturnType<FirestoreClientLike["listCollectionDocs"]>
      > | null = null;
      const includeByParentTimestamp = shouldIncludeDocByWindow(
        state,
        threadDoc,
      );
      let includeByChildTimestamp = false;
      if (state.mode === "delta" && !includeByParentTimestamp) {
        messagesDocs = await firestore.listCollectionDocs(
          `users/${state.legacyFirebaseUid}/aiChatThreads/${threadDoc.id}/messages`,
        );
        includeByChildTimestamp = messagesDocs.some((messageDoc) =>
          shouldIncludeDocByWindow(state, messageDoc),
        );
      }
      if (!includeByParentTimestamp && !includeByChildTimestamp) {
        continue;
      }
      migratedThreadCount += 1;
      await processThreadDoc({
        deps,
        firestore,
        state,
        userId,
        threadDoc,
        messagesDocs,
        acc,
      });
    } catch (error) {
      addWarningToState(state, {
        code: "THREAD_DOC_SKIPPED",
        message: `Skipping chat thread due to processing error: ${serializeErrorForState(
          error,
        )}`,
        details: { threadId: threadDoc.id },
      });
    }
  }

  const persistedCounts = await persistThreadRows({ deps, state, userId, acc });

  state.firestoreCounts.aiChatThreads += migratedThreadCount;
  state.migratedCounts.content_entities += persistedCounts.contentEntities;
  state.migratedCounts.user_content_entities += persistedCounts.libraryEntities;
  state.migratedCounts.user_content_entity_references +=
    persistedCounts.references;
  state.cursors = { ...state.cursors, threads: page.nextPageToken };
  if (!page.nextPageToken) {
    advancePhase(state, "prompts");
  }
}
