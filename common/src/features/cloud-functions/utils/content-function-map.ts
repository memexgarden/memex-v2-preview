import type {
  SaveChatThreadInput,
  SaveChatThreadOutput,
} from "@app/common/features/ai-chat/handlers/types";
import type {
  FetchFaviconInput,
  FetchFaviconOutput,
} from "@app/common/features/favicons/types";
import type {
  SearchNamedEntityFilterOptionsInput,
  SearchNamedEntityFilterOptionsOutput,
} from "@app/common/features/named-entities/types";
import type {
  FetchTweetInput,
  FetchTweetOutput,
} from "@app/common/features/twitter/handlers/types";
import type {
  AnalyzeImageContentInput,
  AnalyzeImageContentOutput,
  FetchImageProxyInput,
  FetchImageProxyOutput,
  PrepareImageUploadInput,
  PrepareImageUploadOutput,
} from "@app/common/features/images/types";
import type {
  SaveLinkedInPostInput,
  SaveLinkedInPostOutput,
} from "@app/common/features/linkedIn/types";
import type {
  GetAvailableTagNamesOutput,
  GetAgentReferenceContextInput,
  GetAgentReferenceContextOutput,
  GetContentEntitiesInput,
  GetContentEntitiesOutput,
  GetContentReferencesInput,
  GetContentReferencesOutput,
  GetPdfSearchSnippetsInput,
  GetPdfSearchSnippetsOutput,
  GetPdfViewerSourceInput,
  GetPdfViewerSourceOutput,
  PreparePdfSourceUploadInput,
  PreparePdfSourceUploadOutput,
  SaveContentFunctionInput,
  SaveContentFunctionOutput,
  SaveContentByUrlInput,
  SaveContentByUrlOutput,
  AddNoteToContentInput,
  AddNoteToContentOutput,
  DeleteContentEntityInput,
  DeleteContentEntityOutput,
  PatchContentEntityMetadataInput,
  PatchContentEntityMetadataOutput,
  SaveUserLibraryEntryInput,
  SaveUserLibraryEntryOutput,
  SetAnnotationPrivateInput,
  SetAnnotationPrivateOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type {
  FetchTranscriptInput,
  FetchTranscriptOutput,
} from "@app/common/features/youtube/types";
import type {
  CreateAutoTaggingRuleInput,
  CreateAutoTaggingRuleOutput,
  EnqueueAutoTaggingBackfillInput,
  EnqueueAutoTaggingBackfillOutput,
  GetAutoTaggingBackfillEstimateInput,
  GetAutoTaggingBackfillEstimateOutput,
  ListAutoTaggingRulesInput,
  ListAutoTaggingRulesOutput,
  ListAutoTaggingBackfillQueueInput,
  ListAutoTaggingBackfillQueueOutput,
} from "@app/common/features/auto-tagging/types";
import type {
  EnrichKindleClippingsBooksInput,
  EnrichKindleClippingsBooksOutput,
} from "@app/common/features/kindle-clippings/types";

/** The cloud functions that read, save, tag and enrich library content. */
export interface ContentFunctionMap {
  "fetch-tweet": { input: FetchTweetInput; output: FetchTweetOutput };
  "fetch-favicon": { input: FetchFaviconInput; output: FetchFaviconOutput };
  "fetch-youtube-transcript": {
    input: FetchTranscriptInput;
    output: FetchTranscriptOutput;
  };
  "save-chat-thread": {
    input: SaveChatThreadInput;
    output: SaveChatThreadOutput;
  };
  "save-content-entity": {
    input: SaveContentFunctionInput;
    output: SaveContentFunctionOutput;
  };
  "save-content-by-url": {
    input: SaveContentByUrlInput;
    output: SaveContentByUrlOutput;
  };
  "add-note-to-content": {
    input: AddNoteToContentInput;
    output: AddNoteToContentOutput;
  };
  "delete-content-entity": {
    input: DeleteContentEntityInput;
    output: DeleteContentEntityOutput;
  };
  "save-user-library-entry": {
    input: SaveUserLibraryEntryInput;
    output: SaveUserLibraryEntryOutput;
  };
  "set-annotation-private": {
    input: SetAnnotationPrivateInput;
    output: SetAnnotationPrivateOutput;
  };
  "patch-content-entity-metadata": {
    input: PatchContentEntityMetadataInput;
    output: PatchContentEntityMetadataOutput;
  };
  "prepare-pdf-source-upload": {
    input: PreparePdfSourceUploadInput;
    output: PreparePdfSourceUploadOutput;
  };
  "get-pdf-search-snippets": {
    input: GetPdfSearchSnippetsInput;
    output: GetPdfSearchSnippetsOutput;
  };
  "get-content-entities": {
    input: GetContentEntitiesInput;
    output: GetContentEntitiesOutput;
  };
  "get-agent-reference-context": {
    input: GetAgentReferenceContextInput;
    output: GetAgentReferenceContextOutput;
  };
  "get-references-for-content-id": {
    input: GetContentReferencesInput;
    output: GetContentReferencesOutput;
  };
  "get-referenced-content-for-content-id": {
    input: GetContentReferencesInput;
    output: GetContentReferencesOutput;
  };
  "get-pdf-viewer-source": {
    input: GetPdfViewerSourceInput;
    output: GetPdfViewerSourceOutput;
  };
  "list-auto-tagging-rules": {
    input: ListAutoTaggingRulesInput;
    output: ListAutoTaggingRulesOutput;
  };
  "create-auto-tagging-rule": {
    input: CreateAutoTaggingRuleInput;
    output: CreateAutoTaggingRuleOutput;
  };
  "get-auto-tagging-backfill-estimate": {
    input: GetAutoTaggingBackfillEstimateInput;
    output: GetAutoTaggingBackfillEstimateOutput;
  };
  "enqueue-auto-tagging-backfill": {
    input: EnqueueAutoTaggingBackfillInput;
    output: EnqueueAutoTaggingBackfillOutput;
  };
  "list-auto-tagging-backfill-queue": {
    input: ListAutoTaggingBackfillQueueInput;
    output: ListAutoTaggingBackfillQueueOutput;
  };
  "retry-connection-failed-auto-tagging": {
    input: Record<string, never>;
    output: { queuedCount: number };
  };
  "enrich-kindle-clippings-books": {
    input: EnrichKindleClippingsBooksInput;
    output: EnrichKindleClippingsBooksOutput;
  };
  "analyze-image-content": {
    input: AnalyzeImageContentInput;
    output: AnalyzeImageContentOutput;
  };
  "fetch-image-proxy": {
    input: FetchImageProxyInput;
    output: FetchImageProxyOutput;
  };
  "prepare-image-upload": {
    input: PrepareImageUploadInput;
    output: PrepareImageUploadOutput;
  };
  "get-available-tag-names": {
    input: Record<string, never>;
    output: GetAvailableTagNamesOutput;
  };
  "search-named-entity-filter-options": {
    input: SearchNamedEntityFilterOptionsInput;
    output: SearchNamedEntityFilterOptionsOutput;
  };
  "save-linked-in-post": {
    input: SaveLinkedInPostInput;
    output: SaveLinkedInPostOutput;
  };
}
