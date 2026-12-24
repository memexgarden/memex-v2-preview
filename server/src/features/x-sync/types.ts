import type { Effect } from "effect";
import type {
  PrefetchedXProfile,
  SaveContentBatchOutput,
  SaveContentItemInput,
} from "@app/common/features/page-interactions/handlers/types";
import type { SpecialTagType } from "@app/common/features/content-tags/types";

export type XAuth =
  | { kind: "oauth2"; accessToken: string }
  | {
      kind: "oauth1";
      apiKey: string;
      apiKeySecret: string;
      accessToken: string;
      accessTokenSecret: string;
    };

export type XRawRecord = Record<string, unknown>;

export interface XPostPage {
  posts: XRawRecord[];
  includes: {
    users?: XRawRecord[];
    media?: XRawRecord[];
    tweets?: XRawRecord[];
  };
  nextToken?: string;
}

export interface XProfilePage {
  profiles: PrefetchedXProfile[];
  nextToken?: string;
}

export interface XBookmarkFolder {
  id: string;
  name: string;
}

export interface XAccount {
  id: string;
  username: string;
  followersCount: number;
  followingCount: number;
  likeCount: number;
  postCount: number;
}

export interface XSyncApiServiceInterface {
  getAccount(auth: XAuth): Promise<XAccount>;
  refreshAccessToken(refreshToken: string): Promise<{
    accessToken: string;
    refreshToken?: string;
  }>;
  listBookmarks(params: XPageParams): Promise<XPostPage>;
  listLikedPosts(params: XPageParams): Promise<XPostPage>;
  listOwnPosts(params: XPageParams & { sinceId?: string }): Promise<XPostPage>;
  listFollowing(params: XPageParams): Promise<XProfilePage>;
  listFollowers(params: XPageParams): Promise<XProfilePage>;
  listBookmarkFolders(params: {
    auth: XAuth;
    xUserId: string;
  }): Promise<XBookmarkFolder[]>;
  listBookmarkFolderPostIds(params: {
    auth: XAuth;
    xUserId: string;
    folderId: string;
  }): Promise<string[]>;
  createLikeSubscription(params: {
    auth: XAuth;
    xUserId: string;
    webhookId: string;
  }): Promise<string>;
  // appAuth is the app-only token of the app that owns the subscription;
  // omitted means Memex's app.
  deleteSubscription(params: {
    subscriptionId: string;
    appAuth?: XAuth;
  }): Promise<void>;
  listWebhooks(appAuth: XAuth): Promise<{ id: string; url: string }[]>;
  createWebhook(params: { appAuth: XAuth; url: string }): Promise<string>;
  deleteWebhook(params: { appAuth: XAuth; webhookId: string }): Promise<void>;
  // consumerSecret is the API key secret of the app that owns the webhook;
  // omitted means Memex's app.
  getWebhookCrcResponseToken(crcToken: string, consumerSecret?: string): string;
  verifyWebhookSignature(params: {
    rawBody: string;
    signature: string | null;
    consumerSecret?: string;
  }): boolean;
}

export interface XHistoryImportRunnerInput {
  userId: string;
}

export interface XHistoryImportRunnerServiceInterface {
  /** Starts the import in the background worker, which answers at once. */
  trigger(input: XHistoryImportRunnerInput): Effect.Effect<void, unknown>;
}

export interface XPageParams {
  auth: XAuth;
  xUserId: string;
  maxResults: number;
  paginationToken?: string;
}

export type XSyncFeed = SpecialTagType;

export type SaveXSyncBatch = (params: {
  userId: string;
  items: SaveContentItemInput[];
}) => Promise<SaveContentBatchOutput>;
