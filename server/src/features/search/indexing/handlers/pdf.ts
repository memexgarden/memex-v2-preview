import { indexCanonicalContent } from "../shared/handler-utils";
import type { IndexingHandler } from "../shared/types";

export const indexPdfContent: IndexingHandler = (context) => {
  const { title, authors, abstract } = context.contentRow;
  return indexCanonicalContent(context, {
    // The chunks come from the stored pages, not from a copy in the metadata.
    row: { ...context.contentRow, pages: undefined },
    fallbackEmbedText: [
      title,
      ...(Array.isArray(authors) ? authors : []),
      abstract,
    ]
      .filter((text) => typeof text === "string" && text)
      .join("\n"),
    embeddingErrorLabel: "PDF embedding error:",
    asyncEmbeddingsFunctionName: "process-pdf-embeddings",
  });
};
