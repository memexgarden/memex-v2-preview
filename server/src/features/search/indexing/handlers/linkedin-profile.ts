import { keepEmbeddedChunkRoles } from "../shared/embedded-chunk-roles";
import { indexCanonicalContent } from "../shared/handler-utils";
import type { IndexingHandler } from "../shared/types";

export const indexLinkedInProfileContent: IndexingHandler = (context) =>
  indexCanonicalContent(context, {
    selectEmbeddings: (embeddings) =>
      keepEmbeddedChunkRoles("linkedinProfile", embeddings),
    embeddingErrorLabel: "LinkedIn profile embedding error:",
  });
