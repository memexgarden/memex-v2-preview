import { extractImageEmbedText } from "../../extractors/types/image";
import { indexCanonicalContent } from "../shared/handler-utils";
import type { IndexingHandler } from "../shared/types";

export const indexImageContent: IndexingHandler = (context) =>
  indexCanonicalContent(context, {
    fallbackEmbedText: extractImageEmbedText(context.contentRow),
    asyncEmbeddingsFunctionName: "process-content-embeddings",
    embeddingErrorLabel: "Image embedding error:",
  });
