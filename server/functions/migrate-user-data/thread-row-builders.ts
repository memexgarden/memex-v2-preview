import { rewriteProseMirrorReferenceIds } from "./annotation-reference-rewrite.ts";
import { normalizeContentMetadata } from "./content-metadata.ts";
import {
  mapContentIdByTypeDeterministic,
  mapContentIdDeterministic,
  mapLibraryIdByTypeDeterministic,
  mapLibraryIdDeterministic,
} from "./deterministic-ids.ts";
import { legacyLookupKey } from "./index-helpers";
import {
  resolveLibraryIdFromLegacyLookup,
  selectorTargetTypeHint,
} from "./legacy-library-lookup.ts";
import { EXTERNAL_CONTENT_TYPES } from "./migration-constants.ts";
import { addWarningToState } from "./migration-state.ts";
import type { ThreadMessageInputs } from "./thread-message-inputs.ts";
import { createTargetLibraryIdResolver } from "./thread-reference-resolution.ts";
import type { ThreadRowAccumulator } from "./thread-row-accumulator.ts";
import type { FirestoreDoc, MigrationState } from "./types.ts";
import {
  cleanObject,
  mapObjectKeysToSnake,
  normalizeContentType,
} from "./value-normalization.ts";

export async function appendUnsavedTargetRows(input: {
  userId: string;
  threadDoc: FirestoreDoc;
  threadLibraryId: string;
  allUnsavedReferences: ThreadMessageInputs["allUnsavedReferences"];
  resolvedLibraryIdsByLegacy: Map<string, string>;
  acc: ThreadRowAccumulator;
}): Promise<void> {
  const {
    userId,
    threadDoc,
    threadLibraryId,
    allUnsavedReferences,
    resolvedLibraryIdsByLegacy,
    acc,
  } = input;
  const { unsavedContentRows, unsavedLibraryRows, referenceRows } = acc;
  for (const { legacyId, data: unsavedData } of allUnsavedReferences) {
    const contentType = normalizeContentType(unsavedData.type);
    const unsavedContentId = await mapContentIdByTypeDeterministic(
      userId,
      legacyId,
      contentType,
    );
    const unsavedLibraryId = await mapLibraryIdByTypeDeterministic(
      userId,
      legacyId,
      contentType,
    );
    const metadata = normalizeContentMetadata(unsavedData);
    const nowIso = new Date().toISOString();

    unsavedContentRows.push({
      id: unsavedContentId,
      type: contentType,
      user_id: EXTERNAL_CONTENT_TYPES.has(contentType) ? null : userId,
      external_id: legacyId,
      created_at: nowIso,
      updated_at: nowIso,
      metadata: cleanObject(metadata),
    });

    unsavedLibraryRows.push({
      id: unsavedLibraryId,
      user_id: userId,
      content_id: unsavedContentId,
      created_at: nowIso,
    });

    referenceRows.push({
      source_library_id: threadLibraryId,
      target_library_id: unsavedLibraryId,
      debug_thread_id: threadDoc.id,
    });
    resolvedLibraryIdsByLegacy.set(
      legacyLookupKey({ legacyId }),
      unsavedLibraryId,
    );
    resolvedLibraryIdsByLegacy.set(
      legacyLookupKey({ legacyId, typeHint: contentType }),
      unsavedLibraryId,
    );
  }
}

export async function appendSelectorRows(input: {
  state: MigrationState;
  userId: string;
  threadDoc: FirestoreDoc;
  threadLibraryId: string;
  threadCreatedAt: string;
  threadUpdatedAt: string;
  allSelectors: ThreadMessageInputs["allSelectors"];
  selectorLibraryIdBySelectorId: Map<string, string>;
  selectorLibraryIdBySelectorContentId: Map<string, string>;
  pageSegmentExternalIds: Map<string, string>;
  resolvedLibraryIdsByLegacy: Map<string, string>;
  acc: ThreadRowAccumulator;
}): Promise<void> {
  const {
    state,
    userId,
    threadDoc,
    threadLibraryId,
    threadCreatedAt,
    threadUpdatedAt,
    allSelectors,
    selectorLibraryIdBySelectorId,
    selectorLibraryIdBySelectorContentId,
    pageSegmentExternalIds,
    resolvedLibraryIdsByLegacy,
    acc,
  } = input;
  const { selectorContentRows, selectorLibraryRows, referenceRows } = acc;
  const resolveTargetLibraryId = createTargetLibraryIdResolver(
    resolvedLibraryIdsByLegacy,
  );

  for (const {
    selectorId,
    selectorData,
    type,
    contentId,
    imageLegacyId,
  } of allSelectors) {
    const selectorContentEntityId = await mapContentIdDeterministic(
      userId,
      selectorId,
    );
    const selectorLibraryId =
      selectorLibraryIdBySelectorId.get(selectorId) ??
      selectorLibraryIdBySelectorContentId.get(selectorContentEntityId) ??
      (await mapLibraryIdByTypeDeterministic(userId, selectorId, "selector"));

    let externalId = selectorId;
    if (type === "page-segment" && contentId) {
      externalId = pageSegmentExternalIds.get(contentId) ?? selectorId;
    } else if (type === "youtube-segment" && contentId) {
      externalId = contentId;
    }

    // Build selector metadata
    const mappedData = mapObjectKeysToSnake(selectorData) as Record<
      string,
      unknown
    >;
    delete mappedData.selector_id;
    delete mappedData.id;
    delete mappedData.content_id;
    delete mappedData.target_id;
    delete mappedData.type;

    const targetLibraryId = contentId
      ? (resolveLibraryIdFromLegacyLookup(resolvedLibraryIdsByLegacy, {
          legacyId: contentId,
          typeHint: selectorTargetTypeHint(type),
        }) ?? resolveTargetLibraryId(contentId))
      : null;
    const selectorTargetType = selectorTargetTypeHint(type);
    const metadataTargetLibraryId = contentId
      ? (resolveLibraryIdFromLegacyLookup(resolvedLibraryIdsByLegacy, {
          legacyId: contentId,
          typeHint: selectorTargetType,
        }) ??
        targetLibraryId ??
        (await (selectorTargetType
          ? mapLibraryIdByTypeDeterministic(
              userId,
              contentId,
              selectorTargetType,
            )
          : mapLibraryIdDeterministic(userId, contentId))))
      : null;
    if (metadataTargetLibraryId) {
      mappedData.target_id = metadataTargetLibraryId;
    }
    if (imageLegacyId) {
      const metadataImageLibraryId =
        resolveLibraryIdFromLegacyLookup(resolvedLibraryIdsByLegacy, {
          legacyId: imageLegacyId,
          typeHint: "image",
        }) ??
        (await mapLibraryIdByTypeDeterministic(userId, imageLegacyId, "image"));
      mappedData.image_id = metadataImageLibraryId;
    }
    if (contentId && !metadataTargetLibraryId) {
      addWarningToState(state, {
        code: "THREAD_REFERENCE_SKIPPED",
        message:
          "Skipping selector target reference due to missing target library row",
        details: {
          threadId: threadDoc.id,
          selectorId,
          targetLegacyId: contentId,
        },
      });
    }

    // Create content_entity for selector
    selectorContentRows.push({
      id: selectorContentEntityId,
      type: "selector",
      user_id: userId,
      external_id: externalId,
      created_at: threadCreatedAt,
      updated_at: threadUpdatedAt,
      metadata: cleanObject({
        selector_type: type,
        ...mappedData,
      }),
    });

    // Create user_content_entity for selector
    selectorLibraryRows.push({
      id: selectorLibraryId,
      user_id: userId,
      content_id: selectorContentEntityId,
      created_at: threadCreatedAt,
    });

    referenceRows.push({
      source_library_id: threadLibraryId,
      target_library_id: selectorLibraryId,
      debug_thread_id: threadDoc.id,
    });

    // Reference: selector (source) → contentId (target)
    if (metadataTargetLibraryId) {
      referenceRows.push({
        source_library_id: selectorLibraryId,
        target_library_id: metadataTargetLibraryId,
        debug_thread_id: threadDoc.id,
      });
    }
  }
}

export function appendMessageReferenceRows(input: {
  state: MigrationState;
  threadDoc: FirestoreDoc;
  threadLibraryId: string;
  inputs: ThreadMessageInputs;
  resolvedLibraryIdsByLegacy: Map<string, string>;
  acc: ThreadRowAccumulator;
}): void {
  const {
    state,
    threadDoc,
    threadLibraryId,
    inputs,
    resolvedLibraryIdsByLegacy,
    acc,
  } = input;
  const {
    allReferenceContentIds,
    processedSelectorIds,
    allEditorReferenceIds,
    llmReferenceEntries,
  } = inputs;
  const { referenceRows } = acc;
  const resolveTargetLibraryId = createTargetLibraryIdResolver(
    resolvedLibraryIdsByLegacy,
  );

  for (const rcId of allReferenceContentIds) {
    if (processedSelectorIds.has(rcId)) continue;
    const targetLibraryId = resolveTargetLibraryId(rcId);
    if (!targetLibraryId) {
      addWarningToState(state, {
        code: "THREAD_REFERENCE_SKIPPED",
        message: "Skipping thread reference due to missing target library row",
        details: { threadId: threadDoc.id, legacyId: rcId },
      });
      continue;
    }
    referenceRows.push({
      source_library_id: threadLibraryId,
      target_library_id: targetLibraryId,
      debug_thread_id: threadDoc.id,
    });
  }

  // -- Step 3b: Collect rows for direct editor references --
  for (const legacyId of allEditorReferenceIds) {
    const targetLibraryId = resolveTargetLibraryId(legacyId);
    if (!targetLibraryId) {
      addWarningToState(state, {
        code: "THREAD_REFERENCE_SKIPPED",
        message:
          "Skipping editor memex-reference due to missing target library row",
        details: { threadId: threadDoc.id, legacyId },
      });
      continue;
    }
    referenceRows.push({
      source_library_id: threadLibraryId,
      target_library_id: targetLibraryId,
      debug_thread_id: threadDoc.id,
    });
  }

  for (const { legacyId, indexNum } of llmReferenceEntries) {
    const mappedLibraryId = resolveTargetLibraryId(legacyId);
    if (!mappedLibraryId) {
      addWarningToState(state, {
        code: "THREAD_LLM_REFERENCE_SKIPPED",
        message:
          "Skipping llmReferences entry due to missing target library row",
        details: { threadId: threadDoc.id, legacyId, indexNum },
      });
      continue;
    }
    referenceRows.push({
      source_library_id: threadLibraryId,
      target_library_id: mappedLibraryId,
      debug_thread_id: threadDoc.id,
    });
    resolvedLibraryIdsByLegacy.set(
      legacyLookupKey({ legacyId }),
      mappedLibraryId,
    );
  }
}

export function buildCleanedThreadMessages(input: {
  userId: string;
  sortedMessages: FirestoreDoc[];
  resolvedLibraryIdsByLegacy: Map<string, string>;
}): Promise<Record<string, unknown>[]> {
  const { userId, sortedMessages, resolvedLibraryIdsByLegacy } = input;
  const resolveTargetLibraryId = createTargetLibraryIdResolver(
    resolvedLibraryIdsByLegacy,
  );
  return Promise.all(
    sortedMessages.map(async (messageDoc) => {
      const messageData = { ...messageDoc.data };
      if (messageData.content != null) {
        messageData.content = await rewriteProseMirrorReferenceIds({
          value: messageData.content,
          userId,
          resolveLibraryId: (legacyId) => resolveTargetLibraryId(legacyId),
          unresolvedReferenceIdPolicy: "keep-legacy-id",
        });
      }
      delete messageData.selectors;
      delete messageData.llmReferences;
      return messageData;
    }),
  );
}

export function appendThreadEntityRows(input: {
  state: MigrationState;
  userId: string;
  threadDoc: FirestoreDoc;
  threadContentId: string;
  threadLibraryId: string;
  threadCreatedAt: string;
  threadUpdatedAt: string;
  linkedLegacyContentId: string | null;
  messages: Record<string, unknown>[];
  resolvedLibraryIdsByLegacy: Map<string, string>;
  acc: ThreadRowAccumulator;
}): void {
  const {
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
  } = input;
  const { threadContentRows, threadLibraryRows, referenceRows } = acc;
  const threadData = threadDoc.data;
  const resolveTargetLibraryId = createTargetLibraryIdResolver(
    resolvedLibraryIdsByLegacy,
  );

  threadContentRows.push({
    id: threadContentId,
    type: "chatThread",
    user_id: userId,
    external_id: threadDoc.id,
    created_at: threadCreatedAt,
    updated_at: threadUpdatedAt,
    metadata: cleanObject({
      title:
        typeof threadData.title === "string"
          ? threadData.title
          : "Untitled Chat",
      messages,
    }),
  });

  threadLibraryRows.push({
    id: threadLibraryId,
    user_id: userId,
    content_id: threadContentId,
    created_at: threadCreatedAt,
  });
  if (linkedLegacyContentId) {
    const targetLibraryId = resolveTargetLibraryId(linkedLegacyContentId);
    if (!targetLibraryId) {
      addWarningToState(state, {
        code: "THREAD_REFERENCE_SKIPPED",
        message:
          "Skipping thread linked-content reference due to missing target library row",
        details: {
          threadId: threadDoc.id,
          legacyId: linkedLegacyContentId,
        },
      });
    } else {
      referenceRows.push({
        source_library_id: threadLibraryId,
        target_library_id: targetLibraryId,
        debug_thread_id: threadDoc.id,
      });
    }
  }
}
