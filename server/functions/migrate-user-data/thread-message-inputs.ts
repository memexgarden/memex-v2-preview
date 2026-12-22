import { extractMemexReferenceContentIdsFromTiptapJSON } from "../../../common/src/features/core/utils/content/compile-annotation-with-references.ts";
import { mapContentIdDeterministic } from "./deterministic-ids.ts";
import type { LegacyLibraryLookup } from "./index-helpers";
import { normalizePotentialImageLegacyReferenceId } from "./legacy-images.ts";
import {
  selectorImageLegacyIdFromRaw,
  selectorTargetLegacyIdFromRaw,
  selectorTargetTypeHint,
  selectorTypeFromRaw,
} from "./legacy-library-lookup.ts";
import { addWarningToState } from "./migration-state.ts";
import type { FirestoreDoc, MigrationState } from "./types.ts";
import { normalizeContentType } from "./value-normalization.ts";

export type ThreadMessageInputs = {
  allSelectors: Array<{
    selectorId: string;
    selectorData: Record<string, unknown>;
    type: string;
    contentId: string;
    imageLegacyId: string | null;
  }>;
  processedSelectorIds: Set<string>;
  allReferenceContentIds: Set<string>;
  allEditorReferenceIds: Set<string>;
  allUnsavedReferences: Array<{
    legacyId: string;
    data: Record<string, unknown>;
  }>;
  llmReferenceEntries: Array<{
    legacyId: string;
    indexNum: number;
  }>;
  pageSegmentContentIds: string[];
};

export function sortThreadMessages(
  messagesDocs: FirestoreDoc[],
): FirestoreDoc[] {
  return [...messagesDocs].sort((a, b) => {
    const aTime = Number(
      (a.data.createdAt as number | undefined) ??
        Date.parse(a.createTime ?? ""),
    );
    const bTime = Number(
      (b.data.createdAt as number | undefined) ??
        Date.parse(b.createTime ?? ""),
    );
    return aTime - bTime;
  });
}

export function collectThreadMessageInputs(input: {
  state: MigrationState;
  threadDoc: FirestoreDoc;
  sortedMessages: FirestoreDoc[];
}): ThreadMessageInputs {
  const { state, threadDoc, sortedMessages } = input;
  const allSelectors: Array<{
    selectorId: string;
    selectorData: Record<string, unknown>;
    type: string;
    contentId: string;
    imageLegacyId: string | null;
  }> = [];
  const processedSelectorIds = new Set<string>();
  const allReferenceContentIds = new Set<string>();
  const allEditorReferenceIds = new Set<string>();
  const allUnsavedReferences: Array<{
    legacyId: string;
    data: Record<string, unknown>;
  }> = [];
  const llmReferenceEntries: Array<{
    legacyId: string;
    indexNum: number;
  }> = [];
  const pageSegmentContentIds: string[] = [];

  for (const messageDoc of sortedMessages) {
    const msgData = messageDoc.data;

    const selectors = msgData.selectors as
      Record<string, Record<string, unknown>> | undefined;
    if (selectors && typeof selectors === "object") {
      for (const [key, selectorValue] of Object.entries(selectors)) {
        if (!selectorValue || typeof selectorValue !== "object") continue;
        const selectorObj = selectorValue as Record<string, unknown>;
        const selectorId =
          (typeof selectorObj.selectorId === "string" &&
            selectorObj.selectorId) ||
          (typeof selectorObj.id === "string" && selectorObj.id) ||
          key;
        const selectorType = selectorTypeFromRaw(selectorObj);
        const contentId = selectorTargetLegacyIdFromRaw(selectorObj) ?? "";
        const imageLegacyId = selectorImageLegacyIdFromRaw(selectorObj);
        allSelectors.push({
          selectorId,
          selectorData: selectorObj,
          type: selectorType,
          contentId,
          imageLegacyId,
        });
        processedSelectorIds.add(selectorId);
        if (selectorType === "page-segment" && contentId) {
          pageSegmentContentIds.push(contentId);
        }
      }
    }

    const llmReferences = msgData.llmReferences as
      Record<string, Record<string, unknown>> | undefined;
    if (llmReferences && typeof llmReferences === "object") {
      for (const [indexStr, refValue] of Object.entries(llmReferences)) {
        if (!refValue || typeof refValue !== "object") continue;
        const refObj = refValue as Record<string, unknown>;
        const refId = normalizePotentialImageLegacyReferenceId(refObj.id) ?? "";
        if (!refId) continue;
        const indexNum = parseInt(indexStr, 10);
        if (!isNaN(indexNum)) {
          llmReferenceEntries.push({
            legacyId: refId,
            indexNum,
          });
        }
      }
    }

    const editorReferenceIds = extractMemexReferenceContentIdsFromTiptapJSON(
      msgData.content,
    );
    for (const refId of editorReferenceIds) {
      const normalizedRefId = normalizePotentialImageLegacyReferenceId(refId);
      if (!normalizedRefId) continue;
      allEditorReferenceIds.add(normalizedRefId);
    }

    const refContentIds = msgData.referenceContentIds as string[] | undefined;
    if (Array.isArray(refContentIds)) {
      for (const rcId of refContentIds) {
        const normalizedRcId = normalizePotentialImageLegacyReferenceId(rcId);
        if (!normalizedRcId) continue;
        allReferenceContentIds.add(normalizedRcId);
      }
    }

    const unsavedRefs =
      msgData.unsavedContentReferences ??
      msgData.unsaved_content_references ??
      msgData.unsavedReferences;
    if (unsavedRefs != null && typeof unsavedRefs === "object") {
      const pushUnsavedReference = (raw: unknown, entryKey?: string): void => {
        if (!raw || typeof raw !== "object") {
          addWarningToState(state, {
            code: "THREAD_UNSAVED_REFERENCE_SKIPPED",
            message:
              "Skipping unsaved content reference because entry is not an object",
            details: {
              threadId: threadDoc.id,
              messageId: messageDoc.id,
              entryKey: entryKey ?? null,
            },
          });
          return;
        }
        const refObj = raw as Record<string, unknown>;
        const legacyId = typeof refObj.id === "string" ? refObj.id.trim() : "";
        if (!legacyId) {
          addWarningToState(state, {
            code: "THREAD_UNSAVED_REFERENCE_SKIPPED",
            message:
              "Skipping unsaved content reference because id is missing or empty",
            details: {
              threadId: threadDoc.id,
              messageId: messageDoc.id,
              entryKey: entryKey ?? null,
            },
          });
          return;
        }
        allUnsavedReferences.push({ legacyId, data: refObj });
      };

      if (Array.isArray(unsavedRefs)) {
        for (const ref of unsavedRefs) {
          pushUnsavedReference(ref);
        }
      } else {
        for (const [key, ref] of Object.entries(unsavedRefs)) {
          pushUnsavedReference(ref, key);
        }
      }
    } else if (unsavedRefs != null) {
      addWarningToState(state, {
        code: "THREAD_UNSAVED_REFERENCE_SKIPPED",
        message:
          "Skipping unsaved content references because container is not an object",
        details: {
          threadId: threadDoc.id,
          messageId: messageDoc.id,
        },
      });
    }
  }

  return {
    allSelectors,
    processedSelectorIds,
    allReferenceContentIds,
    allEditorReferenceIds,
    allUnsavedReferences,
    llmReferenceEntries,
    pageSegmentContentIds,
  };
}

export async function buildThreadReferenceLookupEntries(input: {
  userId: string;
  selectorIds: string[];
  inputs: ThreadMessageInputs;
  linkedLegacyContentId: string | null;
}): Promise<LegacyLibraryLookup[]> {
  const { userId, selectorIds, inputs, linkedLegacyContentId } = input;
  const {
    allSelectors,
    processedSelectorIds,
    allReferenceContentIds,
    allEditorReferenceIds,
    allUnsavedReferences,
    llmReferenceEntries,
  } = inputs;
  const referenceLookupEntries: LegacyLibraryLookup[] = [];
  for (const selectorId of selectorIds) {
    const selectorContentEntityId = await mapContentIdDeterministic(
      userId,
      selectorId,
    );
    referenceLookupEntries.push({
      legacyId: selectorId,
      typeHint: "selector",
    });
    referenceLookupEntries.push({ legacyId: selectorId });
    referenceLookupEntries.push({
      legacyId: selectorContentEntityId,
      typeHint: "selector",
    });
    referenceLookupEntries.push({
      legacyId: selectorContentEntityId,
    });
  }
  for (const { contentId, type } of allSelectors) {
    if (!contentId) continue;
    const targetTypeHint = selectorTargetTypeHint(type);
    if (targetTypeHint) {
      referenceLookupEntries.push({
        legacyId: contentId,
        typeHint: targetTypeHint,
      });
    }
    referenceLookupEntries.push({ legacyId: contentId });
  }
  for (const { imageLegacyId } of allSelectors) {
    if (!imageLegacyId) continue;
    referenceLookupEntries.push({
      legacyId: imageLegacyId,
      typeHint: "image",
    });
    referenceLookupEntries.push({ legacyId: imageLegacyId });
  }
  for (const { legacyId, data } of allUnsavedReferences) {
    const contentType = normalizeContentType(data.type);
    referenceLookupEntries.push({ legacyId });
    referenceLookupEntries.push({ legacyId, typeHint: contentType });
  }
  for (const rcId of allReferenceContentIds) {
    if (processedSelectorIds.has(rcId)) continue;
    referenceLookupEntries.push({ legacyId: rcId });
  }
  for (const { legacyId } of llmReferenceEntries) {
    referenceLookupEntries.push({ legacyId });
  }
  for (const legacyId of allEditorReferenceIds) {
    referenceLookupEntries.push({ legacyId });
    if (processedSelectorIds.has(legacyId)) {
      referenceLookupEntries.push({
        legacyId,
        typeHint: "selector",
      });
    }
  }
  if (linkedLegacyContentId) {
    referenceLookupEntries.push({ legacyId: linkedLegacyContentId });
  }
  return referenceLookupEntries;
}
