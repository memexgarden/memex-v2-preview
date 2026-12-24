import { extractSubstackPublicationEmbedText } from "../../extractors/types/substack-publication";
import { indexCanonicalContent } from "../shared/handler-utils";
import type { IndexingHandler } from "../shared/types";

export const indexSubstackPublicationContent: IndexingHandler = (context) =>
  indexCanonicalContent(context, {
    fallbackEmbedText: extractSubstackPublicationEmbedText(context.contentRow),
    embeddingErrorLabel: "Substack publication embedding error:",
  });
