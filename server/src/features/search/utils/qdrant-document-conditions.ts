import type { QdrantCondition, QdrantFilter } from "./qdrant-search-types";

// Payload keys shared identically by every chunk of a content_id, so step 1
// already guarantees any top-level filter condition on them for each found
// document.
const DOCUMENT_LEVEL_FILTER_KEYS = new Set(["content_id", "user_ids"]);

function isDocumentLevelLeaf(condition: QdrantCondition): boolean {
  if ("key" in condition) {
    return DOCUMENT_LEVEL_FILTER_KEYS.has(condition.key);
  }
  if ("is_empty" in condition) {
    return DOCUMENT_LEVEL_FILTER_KEYS.has(condition.is_empty.key);
  }
  if ("is_null" in condition) {
    return DOCUMENT_LEVEL_FILTER_KEYS.has(condition.is_null.key);
  }
  return false;
}

function isNestedFilter(condition: QdrantCondition): condition is QdrantFilter {
  return (
    !("key" in condition) &&
    !("nested" in condition) &&
    !("is_empty" in condition) &&
    !("is_null" in condition) &&
    !("has_id" in condition)
  );
}

function isPureDocumentLevelCondition(condition: QdrantCondition): boolean {
  if (isDocumentLevelLeaf(condition)) return true;
  if (!isNestedFilter(condition)) return false;
  return (
    (condition.must ?? []).every(isPureDocumentLevelCondition) &&
    (condition.should ?? []).every(isPureDocumentLevelCondition) &&
    (condition.must_not ?? []).every(isPureDocumentLevelCondition)
  );
}

/**
 * Strips document-level conditions already enforced by step 1 while preserving
 * chunk-level conditions (e.g. `chunk_type`, `revision`, `has_id`) verbatim.
 */
export function stripRedundantDocumentConditions(
  filter: QdrantFilter,
): QdrantFilter | undefined {
  const must: QdrantCondition[] = [];
  for (const condition of filter.must ?? []) {
    if (isPureDocumentLevelCondition(condition)) continue;
    if (isNestedFilter(condition)) {
      const stripped = stripRedundantDocumentConditions(condition);
      if (!stripped) continue;
      if (
        stripped.must?.length &&
        !stripped.should?.length &&
        !stripped.must_not?.length
      ) {
        must.push(...stripped.must);
      } else {
        must.push(stripped);
      }
      continue;
    }
    must.push(condition);
  }
  const should =
    filter.should?.length && !filter.should.every(isPureDocumentLevelCondition)
      ? filter.should
      : undefined;
  const mustNot = filter.must_not?.filter(
    (condition) => !isPureDocumentLevelCondition(condition),
  );
  const result: QdrantFilter = {
    ...(must.length ? { must } : {}),
    ...(should ? { should } : {}),
    ...(mustNot?.length ? { must_not: mustNot } : {}),
  };
  return result.must || result.should || result.must_not ? result : undefined;
}
