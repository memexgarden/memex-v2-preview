import { indexCanonicalContent } from "../shared/handler-utils";
import type { IndexingHandler } from "../shared/types";

const BOOK_EMBEDDABLE_CHUNK_ROLES = new Set(["title", "description"]);

export const indexBookContent: IndexingHandler = (context) =>
  indexCanonicalContent(context, {
    selectEmbeddings: (embeddings) =>
      embeddings.filter(({ type }) => BOOK_EMBEDDABLE_CHUNK_ROLES.has(type)),
    asyncEmbeddingsFunctionName: "process-content-embeddings",
    embeddingErrorLabel: "Book embedding error:",
  });
