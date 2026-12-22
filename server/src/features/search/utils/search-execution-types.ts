import type { NamedEntitySearchEvidence } from "@app/common/features/named-entities/search-evidence";
import type {
  ContentEntity,
  TagEntity,
  ContentReferences,
} from "@app/common/features/page-interactions/types";
import type {
  SearchChunkMatchContext,
  SearchRetrievalDebugResultScore,
} from "@app/common/features/cloud-functions/services/types";

export type SearchExecutionResult = {
  results: ContentEntity[];
  extraEntities: ContentEntity[];
  referencedEntities: ContentEntity[];
  referencedTags: TagEntity[];
  referencesByContentEntityId: NonNullable<
    ContentReferences["referencesByContentEntityId"]
  >;
  chunkMatches: Array<{
    resultId: string;
    contentEntityId: string;
    sourceContentEntityId: string;
    evidenceScore?: number;
    contributionScore?: number;
    namedEntityEvidence?: NamedEntitySearchEvidence[];
  }>;
  /** Ranking-only output: each result's matched chunks in match order. */
  rankingMatchedChunksByResultId?: Record<string, RankingMatchedChunk[]>;
  lexicalCoverageEvidenceByResultId?: Record<string, string[]>;
  exactChunkMatchesByResultId?: Record<string, SearchChunkMatchContext[]>;
  resultScores?: SearchRetrievalDebugResultScore[];
  /**
   * The ranking did not check library membership: each visible page must
   * keep only candidates that are still saved (`selectSavedLibraryPage`).
   */
  pageMembershipCheckApplied?: boolean;
};

export type RankingMatchedChunk = { searchChunkId: string; isTitle: boolean };

export type SearchChunkMatch = SearchExecutionResult["chunkMatches"][number];
