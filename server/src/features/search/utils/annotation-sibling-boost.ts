import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type {
  SearchRetrievalDebugResultScore,
  SearchRetrievalDebug,
} from "@app/common/features/cloud-functions/services/types";
import { getContentEntityValue } from "./search-result-entities";
import { isAnnotationMemoryStyleSearchQuery } from "./search-rewrite-intent";

export function applyAnnotationSiblingSpecificityBoost(params: {
  query: string | undefined;
  results: ContentEntity[];
  resultScores: SearchRetrievalDebugResultScore[];
}): {
  results: ContentEntity[];
  diagnostic: NonNullable<
    SearchRetrievalDebug["annotationSiblingSpecificityBoost"]
  >;
} {
  if (!isAnnotationMemoryStyleSearchQuery(params.query)) {
    return {
      results: params.results,
      diagnostic: {
        applied: false,
        groups: [],
      },
    };
  }

  const scoreByResultId = new Map(
    params.resultScores.map((score) => [score.resultId, score]),
  );
  const candidates = params.results.flatMap((entity, index) => {
    if (entity.type !== "annotation") {
      return [];
    }

    const parentContentIdsValue = getContentEntityValue(
      entity,
      "parentContentIds",
    );
    const parentContentIds = Array.isArray(parentContentIdsValue)
      ? parentContentIdsValue.filter(
          (value): value is string => typeof value === "string",
        )
      : [];
    const ranking = scoreByResultId.get(entity.id)?.ranking;
    if (parentContentIds.length === 0 || !ranking?.hasAnchorEvidence) {
      return [];
    }

    return [
      {
        entity,
        index,
        parentContentIds,
        specificity:
          0.9 * ranking.normalizedVectorScore +
          0.1 * ranking.normalizedFtsScore,
        weightedAnchorEvidence: ranking.weightedAnchorEvidence,
      },
    ];
  });

  if (candidates.length <= 1) {
    return {
      results: params.results,
      diagnostic: {
        applied: false,
        groups: [],
      },
    };
  }

  const roots = candidates.map((_, index) => index);
  const findRoot = (index: number): number => {
    let root = index;
    while (roots[root] !== root) {
      root = roots[root];
    }
    while (roots[index] !== index) {
      const parent = roots[index];
      roots[index] = root;
      index = parent;
    }
    return root;
  };
  const union = (left: number, right: number): void => {
    const leftRoot = findRoot(left);
    const rightRoot = findRoot(right);
    if (leftRoot !== rightRoot) {
      roots[rightRoot] = leftRoot;
    }
  };
  const firstCandidateByParentId = new Map<string, number>();

  candidates.forEach((candidate, candidateIndex) => {
    for (const parentContentId of candidate.parentContentIds) {
      const existingIndex = firstCandidateByParentId.get(parentContentId);
      if (existingIndex == null) {
        firstCandidateByParentId.set(parentContentId, candidateIndex);
      } else {
        union(existingIndex, candidateIndex);
      }
    }
  });

  const candidatesByRoot = new Map<
    number,
    Array<(typeof candidates)[number]>
  >();
  candidates.forEach((candidate, candidateIndex) => {
    const root = findRoot(candidateIndex);
    const group = candidatesByRoot.get(root) ?? [];
    group.push(candidate);
    candidatesByRoot.set(root, group);
  });

  const results = [...params.results];
  const groups: NonNullable<
    SearchRetrievalDebug["annotationSiblingSpecificityBoost"]
  >["groups"] = [];

  for (const candidatesInGroup of candidatesByRoot.values()) {
    if (candidatesInGroup.length <= 1) {
      continue;
    }

    const positions = candidatesInGroup
      .map((candidate) => candidate.index)
      .sort((left, right) => left - right);
    const sortedCandidates = [...candidatesInGroup].sort(
      (left, right) =>
        right.specificity - left.specificity ||
        right.weightedAnchorEvidence - left.weightedAnchorEvidence ||
        left.index - right.index,
    );
    const beforeResultIds = positions.map((position) => results[position].id);
    positions.forEach((position, index) => {
      results[position] = sortedCandidates[index].entity;
    });
    const afterResultIds = positions.map((position) => results[position].id);

    if (
      beforeResultIds.some(
        (resultId, index) => resultId !== afterResultIds[index],
      )
    ) {
      groups.push({
        parentContentIds: [
          ...new Set(
            candidatesInGroup.flatMap(
              (candidate) => candidate.parentContentIds,
            ),
          ),
        ].sort(),
        beforeResultIds,
        afterResultIds,
      });
    }
  }

  return {
    results,
    diagnostic: {
      applied: groups.length > 0,
      groups,
    },
  };
}
