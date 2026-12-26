import { Effect } from "effect";
import { indexCanonicalContent } from "../shared/handler-utils";
import { linkAuthorTitle } from "../shared/link-author-title";
import type { IndexingHandler } from "../shared/types";

const YOUTUBE_EMBEDDING_BATCH_SIZE = 12;
const YOUTUBE_EMBEDDING_BATCH_CONCURRENCY = 3;

export const indexYoutubeContent: IndexingHandler = (context) =>
  indexCanonicalContent(context, {
    asyncEmbeddingsFunctionName: "process-content-embeddings",
    asyncEmbeddingsBatchSize: YOUTUBE_EMBEDDING_BATCH_SIZE,
    batchSize: YOUTUBE_EMBEDDING_BATCH_SIZE,
    concurrency: YOUTUBE_EMBEDDING_BATCH_CONCURRENCY,
    embeddingErrorLabel: "YouTube batched embedding error:",
  }).pipe(
    Effect.tap(() =>
      linkAuthorTitle(context, {
        type: "youtubeChannel",
        externalId: context.contentRow.channel_id,
        titleFields: ["title"],
        waitForIndexing: true,
      }),
    ),
  );
