import type {
  ExecuteMemexActionInput,
  ExecuteMemexActionOutput,
} from "@app/common/features/agent-actions/types";
import type {
  IndexChatThreadInput,
  IndexChatThreadOutput,
} from "@app/common/features/ai-chat/handlers/types";
import type {
  GetContentInput,
  GetContentOutput,
} from "@app/common/features/content-api/types";
import type { MemexPrices } from "@app/common/features/memex-services/types";
import type {
  CloudFunctionMap,
  CloudFunctionName,
} from "@app/common/features/cloud-functions/services/types";
import type {
  PrepareImageUploadInput,
  PrepareImageUploadOutput,
  UploadImageInput,
  UploadImageOutput,
} from "@app/common/features/images/types";
import type {
  MediaTranscription,
  VideoMetadata,
} from "@app/common/features/media-transcription/types";
import type {
  DeleteUserAccountInput,
  DeleteUserAccountOutput,
} from "../users/handlers/types";
import type {
  AgentCreateUserInput,
  AgentCreateUserOutput,
} from "@app/common/features/entitlements/types";
import type {
  AutoTagContentInput,
  AutoTagContentOutput,
} from "../auto-tagging/types";
import type {
  ProcessVoiceInputRequest,
  ProcessVoiceInputResult,
} from "@app/common/features/voice-input/types";

export type RegisteredUnaryFunctionName =
  | "agent-create-user"
  | "create-landing-demo-session"
  | "initialize-user"
  | "transcribe-media"
  | "process-voice-input"
  | "mcp-server"
  | "execute-action"
  | "stripe-webhook"
  | "revenuecat-webhook"
  | "fetch-tweet"
  | "fetch-favicon"
  | "fetch-youtube-transcript"
  | "analyze-image-content"
  | "fetch-image-proxy"
  | "checkout"
  | "open-checkout-link"
  | "create-billing-portal"
  | "get-saved-card"
  | "connect-self-hosted-instance"
  | "self-hosted-services"
  | "get-content"
  | "prices"
  | "get-available-plans"
  | "get-current-billing-summary"
  | "restore-ios-purchase"
  | "sync-mobile-purchase"
  | "get-available-tag-names"
  | "search-named-entity-filter-options"
  | "complete-onboarding"
  | "save-linked-in-post"
  | "save-content-entity"
  | "save-content-by-url"
  | "add-note-to-content"
  | "delete-content-entity"
  | "save-user-library-entry"
  | "set-annotation-private"
  | "patch-content-entity-metadata"
  | "prepare-pdf-source-upload"
  | "get-content-entities"
  | "get-agent-reference-context"
  | "get-references-for-content-id"
  | "get-referenced-content-for-content-id"
  | "get-user-profiles-by-ids"
  | "get-current-user-settings"
  | "update-user-profile"
  | "sync-x-profile"
  | "unlink-x-profile"
  | "upload-user-avatar"
  | "upload-user-banner"
  | "get-pdf-search-snippets"
  | "create-shared-search-scope"
  | "ensure-shared-library-entry-link"
  | "create-shared-library-entry-invite"
  | "claim-shared-resource-invite"
  | "resolve-shared-invite"
  | "execute-shared-search"
  | "get-shared-resource"
  | "get-shared-search-scope"
  | "list-shared-library-entry-links"
  | "list-shared-note-sources-for-content"
  | "list-shared-resource-grants"
  | "list-shared-search-links"
  | "list-visited-shared-search-links"
  | "delete-shared-library-entry-link"
  | "delete-shared-resource-grant"
  | "delete-shared-search-link"
  | "update-shared-library-entry-link-metadata"
  | "update-shared-library-entry-link-permission"
  | "update-shared-search-link-metadata"
  | "delete-visited-shared-search-link"
  | "update-visited-shared-search-link-alias"
  | "create-view"
  | "update-view"
  | "delete-view"
  | "get-view"
  | "join-view"
  | "list-views"
  | "share-view"
  | "delete-shared-view-link"
  | "execute-view-search"
  | "add-content-to-view"
  | "remove-content-from-view"
  | "enrich-content"
  | "enrich-kindle-clippings-books"
  | "process-twitter-mention"
  | "tiktok-enrich-content"
  | "prepare-image-upload"
  | "upload-image"
  | "index-content"
  | "auto-tag-content"
  | "list-auto-tagging-rules"
  | "create-auto-tagging-rule"
  | "get-auto-tagging-backfill-estimate"
  | "enqueue-auto-tagging-backfill"
  | "list-auto-tagging-backfill-queue"
  | "retry-connection-failed-auto-tagging"
  | "process-pdf-embeddings"
  | "search"
  | "search-content"
  | "llm-request-non-streaming-fn"
  | "get-model-credit-balance"
  | "get-model-credit-activity"
  | "set-openrouter-credential"
  | "delete-openrouter-credential"
  | "get-openrouter-credential-status"
  | "index-chat-thread"
  | "save-chat-thread"
  | "manage-openrouter-key"
  | "refresh-openrouter-models"
  | "manage-x-developer-credentials"
  | "manage-x-sync"
  | "manage-elevenlabs-key"
  | "delete-user-account"
  | "public-image";

export type RegisteredStreamFunctionName = "stream-search";

export type RegisteredFunctionName =
  RegisteredUnaryFunctionName | RegisteredStreamFunctionName;

export type RegisteredFunctionIOMap = Pick<
  CloudFunctionMap,
  Extract<RegisteredUnaryFunctionName, CloudFunctionName>
> & {
  "agent-create-user": {
    input: AgentCreateUserInput;
    output: AgentCreateUserOutput;
  };
  "self-hosted-services": {
    input: unknown;
    output: unknown;
  };
  "index-chat-thread": {
    input: IndexChatThreadInput;
    output: IndexChatThreadOutput;
  };
  prices: {
    input: Record<string, never>;
    output: MemexPrices;
  };
  "get-content": {
    input: GetContentInput;
    output: GetContentOutput;
  };
  "initialize-user": {
    input: { userId?: unknown };
    output: { ok: boolean };
  };
  "transcribe-media": {
    input: {
      audioUrl?: string;
      audioBase64?: string;
      metadata?: VideoMetadata;
      identifiers?: string[];
    };
    output: MediaTranscription;
  };
  "process-voice-input": {
    input: ProcessVoiceInputRequest;
    output: ProcessVoiceInputResult;
  };
  "mcp-server": {
    input: unknown;
    output: Response;
  };
  "execute-action": {
    input: ExecuteMemexActionInput;
    output: ExecuteMemexActionOutput;
  };
  "stripe-webhook": {
    input: unknown;
    output: Response;
  };
  "revenuecat-webhook": {
    input: unknown;
    output: Response;
  };
  "process-twitter-mention": {
    input: {
      tweetId?: string;
    };
    output: {
      processed: boolean;
      status:
        | "received"
        | "processing"
        | "replied"
        | "ignored"
        | "failed"
        | "missing";
      replyTweetIds?: string[];
    };
  };
  "tiktok-enrich-content": {
    input: {
      entity_id?: string;
    };
    output: {
      success: boolean;
      updated: boolean;
      message?: string;
    };
  };
  "enrich-content": {
    input: CloudFunctionMap["enrich-content"]["input"];
    output: CloudFunctionMap["enrich-content"]["output"];
  };
  "enrich-kindle-clippings-books": {
    input: CloudFunctionMap["enrich-kindle-clippings-books"]["input"];
    output: CloudFunctionMap["enrich-kindle-clippings-books"]["output"];
  };
  "prepare-image-upload": {
    input: PrepareImageUploadInput;
    output: PrepareImageUploadOutput;
  };
  "upload-image": {
    input: UploadImageInput;
    output: UploadImageOutput;
  };
  "process-pdf-embeddings": {
    input: {
      entity_id?: string;
      index_start?: number;
      limit?: number;
      job_id?: string;
    };
    output: {
      success: boolean;
      embeddingUpdated: boolean;
      message?: string;
    };
  };
  "auto-tag-content": {
    input: AutoTagContentInput;
    output: AutoTagContentOutput;
  };
  "delete-user-account": {
    input: DeleteUserAccountInput;
    output: DeleteUserAccountOutput;
  };
  "create-view": {
    input: CloudFunctionMap["create-view"]["input"];
    output: CloudFunctionMap["create-view"]["output"];
  };
  "update-view": {
    input: CloudFunctionMap["update-view"]["input"];
    output: CloudFunctionMap["update-view"]["output"];
  };
  "delete-view": {
    input: CloudFunctionMap["delete-view"]["input"];
    output: CloudFunctionMap["delete-view"]["output"];
  };
  "get-view": {
    input: CloudFunctionMap["get-view"]["input"];
    output: CloudFunctionMap["get-view"]["output"];
  };
  "join-view": {
    input: CloudFunctionMap["join-view"]["input"];
    output: CloudFunctionMap["join-view"]["output"];
  };
  "list-views": {
    input: CloudFunctionMap["list-views"]["input"];
    output: CloudFunctionMap["list-views"]["output"];
  };
  "share-view": {
    input: CloudFunctionMap["share-view"]["input"];
    output: CloudFunctionMap["share-view"]["output"];
  };
  "delete-shared-view-link": {
    input: CloudFunctionMap["delete-shared-view-link"]["input"];
    output: CloudFunctionMap["delete-shared-view-link"]["output"];
  };
  "execute-view-search": {
    input: CloudFunctionMap["execute-view-search"]["input"];
    output: CloudFunctionMap["execute-view-search"]["output"];
  };
  "add-content-to-view": {
    input: CloudFunctionMap["add-content-to-view"]["input"];
    output: CloudFunctionMap["add-content-to-view"]["output"];
  };
  "remove-content-from-view": {
    input: CloudFunctionMap["remove-content-from-view"]["input"];
    output: CloudFunctionMap["remove-content-from-view"]["output"];
  };
  "public-image": {
    input: Record<string, never>;
    output: Response;
  };
  "stream-search": {
    input: CloudFunctionMap["stream-search"]["input"];
    output: Response;
  };
};

/** Tells which names have a registered function, and of which kind. */
export interface RegisteredFunctionNames {
  isRegisteredUnaryFunctionName(
    name: string,
  ): name is RegisteredUnaryFunctionName;
  isRegisteredStreamFunctionName(
    name: string,
  ): name is RegisteredStreamFunctionName;
}
