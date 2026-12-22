import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type {
  SearchChunkMatchContext,
  SearchChunkMatchContextsByResultId,
} from "@app/common/features/cloud-functions/services/types";
import { normalizeWebContentEntities } from "@app/common/features/page-interactions/utils/normalize-web-content-entity";
import { extractContentText } from "../extractors/registry";
import type {
  SearchRerankCandidateSummary,
  SearchRerankEvidenceSummary,
} from "../logic/types";
import { getStringEntityValue } from "./search-result-entities";

const RERANK_CANDIDATE_TEXT_CHAR_LIMIT = 500;

const RERANK_CHUNK_TEXT_CHAR_LIMIT = 500;

const RERANK_EVIDENCE_LIMIT = 2;

async function summarizeEntityForRerank(entity: ContentEntity): Promise<{
  id: string;
  type: string;
  searchableText: string;
}> {
  const normalizedEntity = normalizeWebContentEntities([entity])[0] ?? entity;
  const searchableText = await extractContentText(
    normalizedEntity.type,
    normalizedEntity as unknown as Record<string, unknown>,
    "rerank",
  );

  return {
    id: normalizedEntity.id,
    type: normalizedEntity.type,
    searchableText: searchableText.slice(0, RERANK_CANDIDATE_TEXT_CHAR_LIMIT),
  };
}

function isMatchedRerankChunk(
  chunk: SearchChunkMatchContext["chunks"][number],
  context: SearchChunkMatchContext,
): boolean {
  const metadata =
    chunk.metadata && typeof chunk.metadata === "object"
      ? (chunk.metadata as Record<string, unknown>)
      : {};

  return (
    chunk.id === context.matchedSourceContentId ||
    metadata.anchor_selector_content_id === context.matchedSourceContentId
  );
}

export async function summarizeEntityForChunkAwareRerank(
  entity: ContentEntity,
  chunkContextsByResultId?: SearchChunkMatchContextsByResultId,
): Promise<SearchRerankCandidateSummary> {
  const normalizedEntity = normalizeWebContentEntities([entity])[0] ?? entity;
  const entitySearchableText = (
    await summarizeEntityForRerank(normalizedEntity)
  ).searchableText;
  const evidence = (chunkContextsByResultId?.[normalizedEntity.id] ?? [])
    .slice(0, RERANK_EVIDENCE_LIMIT)
    .map((context): SearchRerankEvidenceSummary => ({
      matchedSourceContentId: context.matchedSourceContentId,
      evidenceScore: context.evidenceScore,
      contributionScore: context.contributionScore,
      namedEntityEvidence: context.namedEntityEvidence,
      chunks: context.chunks.map((chunk) => ({
        role: isMatchedRerankChunk(chunk, context) ? "matched" : "context",
        index: chunk.index,
        type: chunk.type,
        text: chunk.text.slice(0, RERANK_CHUNK_TEXT_CHAR_LIMIT),
      })),
    }));

  return {
    id: normalizedEntity.id,
    type: normalizedEntity.type,
    title: getStringEntityValue(normalizedEntity, [
      "title",
      "name",
      "description",
    ]),
    url: getStringEntityValue(normalizedEntity, [
      "url",
      "normalized_url",
      "external_url",
    ]),
    evidence,
    ...(entitySearchableText.length > 0
      ? evidence.length > 0
        ? { entitySearchableText }
        : { fallbackSearchableText: entitySearchableText }
      : {}),
  };
}

export function summarizeLightweightEntityForRerank(
  entity: ContentEntity,
  matchedTexts: string[] | undefined,
): SearchRerankCandidateSummary {
  const normalizedEntity = normalizeWebContentEntities([entity])[0] ?? entity;
  const matchedText = matchedTexts?.find((text) => text.trim().length > 0);

  return {
    id: normalizedEntity.id,
    type: normalizedEntity.type,
    title: getStringEntityValue(normalizedEntity, [
      "title",
      "name",
      "description",
    ]),
    evidence: matchedText
      ? [
          {
            matchedSourceContentId: normalizedEntity.id,
            chunks: [
              {
                role: "matched",
                index: 0,
                type: "search",
                text: matchedText.slice(0, RERANK_CHUNK_TEXT_CHAR_LIMIT),
              },
            ],
          },
        ]
      : [],
  };
}
