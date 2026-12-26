import { extractInstagramEmbedText } from "../../extractors/types/instagram";
import { keepEmbeddedChunkRoles } from "../shared/embedded-chunk-roles";
import { indexCanonicalContent } from "../shared/handler-utils";
import type { IndexingHandler } from "../shared/types";

export const indexInstagramContent: IndexingHandler = (context) =>
  indexCanonicalContent(context, {
    fallbackEmbedText: extractInstagramEmbedText(context.contentRow),
    embeddingErrorLabel: "Instagram embedding error:",
  });

export const indexInstagramProfileContent: IndexingHandler = (context) =>
  indexCanonicalContent(context, {
    selectEmbeddings: (embeddings) =>
      keepEmbeddedChunkRoles("instagramProfile", embeddings),
    embeddingErrorLabel: "Instagram profile embedding error:",
  });
