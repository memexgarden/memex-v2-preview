import { indexCanonicalContent } from "../shared/handler-utils";
import type { IndexingHandler } from "../shared/types";

export const indexWebContent: IndexingHandler = (context) =>
  indexCanonicalContent(context, {
    asyncEmbeddingsFunctionName: "process-content-embeddings",
    embeddingErrorLabel: "Web HTML embedding error:",
  });
