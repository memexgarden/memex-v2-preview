import { keepEmbeddedChunkRoles } from "../shared/embedded-chunk-roles";
import { indexCanonicalContent } from "../shared/handler-utils";
import type { IndexingHandler } from "../shared/types";

export const indexTwitterProfileContent: IndexingHandler = (context) =>
  indexCanonicalContent(context, {
    selectEmbeddings: (embeddings) =>
      keepEmbeddedChunkRoles("twitterProfile", embeddings),
    embeddingErrorLabel: "Twitter profile embedding error:",
  });
