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
  getAccount(auth: XAuth): Effect.Effect<XAccount, unknown>;
  /** Uses the token up. Without the new one, the sign-in of the user is lost. */
  refreshAccessToken(
    refreshToken: string,
  ): Effect.Effect<{ accessToken: string; refreshToken?: string }, unknown>;
  listBookmarks(params: XPageParams): Effect.Effect<XPostPage, unknown>;
  listLikedPosts(params: XPageParams): Effect.Effect<XPostPage, unknown>;
  listOwnPosts(
    params: XPageParams & { sinceId?: string },
  ): Effect.Effect<XPostPage, unknown>;
  listFollowing(params: XPageParams): Effect.Effect<XProfilePage, unknown>;
  listFollowers(params: XPageParams): Effect.Effect<XProfilePage, unknown>;
  listBookmarkFolders(params: {
    auth: XAuth;
    xUserId: string;
  }): Effect.Effect<XBookmarkFolder[], unknown>;
  listBookmarkFolderPostIds(params: {
    auth: XAuth;
    xUserId: string;
    folderId: string;
  }): Effect.Effect<string[], unknown>;
  createLikeSubscription(params: {
    auth: XAuth;
    xUserId: string;
    webhookId: string;
  }): Effect.Effect<string, unknown>;
  // appAuth is the app-only token of the app that owns the subscription;
  // omitted means Memex's app.
  deleteSubscription(params: {
    subscriptionId: string;
    appAuth?: XAuth;
  }): Effect.Effect<void, unknown>;
  listWebhooks(
    appAuth: XAuth,
  ): Effect.Effect<{ id: string; url: string }[], unknown>;
  createWebhook(params: {
    appAuth: XAuth;
    url: string;
  }): Effect.Effect<string, unknown>;
  deleteWebhook(params: {
    appAuth: XAuth;
    webhookId: string;
  }): Effect.Effect<void, unknown>;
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
