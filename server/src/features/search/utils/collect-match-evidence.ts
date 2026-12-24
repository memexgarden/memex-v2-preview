import { Effect } from "effect";
import { readEffect } from "../../core/utils/read-effect";
import { QDRANT_BM25_ENGLISH_STOPWORDS } from "../../core/utils/qdrant-keyword-match";
import type { QdrantSearchStorageInterface } from "../storage/types";
import type { QdrantChunkScore } from "../types";
import {
  nameKey,
  SAME_PASSAGE_KEY,
  textHasSpelling,
  tokenizeMatchText,
  type SearchMatchConcept,
  type SearchMatchPlan,
} from "./search-match-plan";

/** The most texts that one search reads to check that words are adjacent. */
const MAX_PHRASE_CHECK_TEXTS = 400;
const TEXTS_PER_READ = 100;

/** The keyword chunks that contain a concept or phrase of the query. */
export interface SearchMatchChunks {
  term: string;
  search_chunk_ids: string[];
}

type ChunkScores = Map<string, number>;

// Qdrant looks up the parts of a decimal number separately.
const needsTextCheck = (spelling: string[]) =>
  spelling.length > 1 || spelling[0].includes(".");

const lookedUpWords = (spelling: string[]) =>
  spelling.filter((word) => !QDRANT_BM25_ENGLISH_STOPWORDS.has(word));

function chunksWithAllWords(
  words: string[],
  chunksByWord: ReadonlyMap<string, ChunkScores>,
): ChunkScores {
  const [first, ...rest] = words
    .map((word) => chunksByWord.get(word) ?? new Map<string, number>())
    .sort((left, right) => left.size - right.size);
  const shared: ChunkScores = new Map();
  for (const [id, score] of first ?? []) {
    if (rest.every((chunks) => chunks.has(id))) {
      shared.set(
        id,
        rest.reduce((sum, chunks) => sum + (chunks.get(id) ?? 0), score),
      );
    }
  }
  return shared;
}

/**
 * Finds which keyword chunks contain each concept and phrase of the query.
 * Qdrant answers for single words. The texts decide whether words that share a
 * chunk also stand next to each other.
 */
export const collectMatchEvidence = Effect.fnUntraced(function* (params: {
  plan: SearchMatchPlan;
  lexical: QdrantChunkScore[];
  qdrant: Pick<QdrantSearchStorageInterface, "queryChunkScores">;
  getSearchChunkTexts: (
    ids: string[],
  ) => Promise<Array<{ id: string; text: string }>>;
}): Effect.fn.Return<SearchMatchChunks[], unknown> {
  const { plan, qdrant } = params;
  const targets: SearchMatchConcept[] = [...plan.concepts, ...plan.phrases];
  const chunkIds = params.lexical.map(({ id }) => id);
  if (chunkIds.length === 0) return [];
  const words = [
    ...new Set(
      targets.flatMap(({ spellings }) => spellings.flatMap(lookedUpWords)),
    ),
  ];
  const chunksByWord = new Map(
    yield* Effect.all(
      words.map((word) =>
        readEffect((signal) =>
          qdrant.queryChunkScores(
            {
              kind: "lexical",
              text: word,
              // These ids came from the scoped keyword query, so they are in
              // scope.
              filter: { must: [{ has_id: chunkIds }] },
              limit: chunkIds.length,
            },
            { signal },
          ),
        ).pipe(
          Effect.map((hits): [string, ChunkScores] => [
            word,
            new Map(hits.map(({ id, score }) => [id, score])),
          ]),
        ),
      ),
      { concurrency: "unbounded" },
    ),
  );

  const phraseCandidates: ChunkScores = new Map();
  for (const { spellings } of targets) {
    for (const spelling of spellings) {
      if (!needsTextCheck(spelling)) continue;
      const shared = chunksWithAllWords(lookedUpWords(spelling), chunksByWord);
      for (const [id, score] of shared) {
        phraseCandidates.set(
          id,
          Math.max(score, phraseCandidates.get(id) ?? 0),
        );
      }
    }
  }
  const textIds = [...phraseCandidates]
    .sort(([, left], [, right]) => right - left)
    .slice(0, MAX_PHRASE_CHECK_TEXTS)
    .map(([id]) => id);
  const reads: string[][] = [];
  for (let start = 0; start < textIds.length; start += TEXTS_PER_READ) {
    reads.push(textIds.slice(start, start + TEXTS_PER_READ));
  }
  const checkedTexts = (yield* Effect.all(
    reads.map((ids) => readEffect(() => params.getSearchChunkTexts(ids))),
    { concurrency: "unbounded" },
  ))
    .flat()
    .map(({ id, text }) => ({ id, tokens: tokenizeMatchText(text) }));

  const evidence = targets.map(({ key, spellings }) => {
    const singleWords = spellings.filter(
      (spelling) => !needsTextCheck(spelling),
    );
    const adjacentWords = spellings.filter(needsTextCheck);
    return {
      term: key,
      search_chunk_ids: [
        ...new Set([
          ...singleWords.flatMap(([word]) => [
            ...(chunksByWord.get(word)?.keys() ?? []),
          ]),
          ...checkedTexts
            .filter(({ tokens }) => textHasSpelling(tokens, adjacentWords))
            .map(({ id }) => id),
        ]),
      ],
    };
  });
  const conceptsByChunk = new Map<string, number>();
  for (const { search_chunk_ids } of evidence.slice(0, plan.concepts.length)) {
    for (const id of search_chunk_ids)
      conceptsByChunk.set(id, (conceptsByChunk.get(id) ?? 0) + 1);
  }
  return [
    ...evidence,
    ...plan.concepts.flatMap(({ name }) =>
      name
        ? [
            {
              term: nameKey(name),
              search_chunk_ids: [...(chunksByWord.get(name)?.keys() ?? [])],
            },
          ]
        : [],
    ),
    {
      term: SAME_PASSAGE_KEY,
      search_chunk_ids: [...conceptsByChunk]
        .filter(([, count]) => count === plan.concepts.length)
        .map(([id]) => id),
    },
  ];
});
