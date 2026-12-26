import { extractTranscribedMediaEmbedText } from "../../extractors/types/transcribed-media";
import { indexCanonicalContent } from "../shared/handler-utils";
import type { IndexingHandler } from "../shared/types";

export const indexTranscribedMediaContent: IndexingHandler = (context) =>
  indexCanonicalContent(context, {
    fallbackEmbedText: extractTranscribedMediaEmbedText(context.contentRow),
    embeddingErrorLabel: "Transcribed media embedding error:",
  });
