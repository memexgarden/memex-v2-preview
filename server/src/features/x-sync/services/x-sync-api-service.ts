import crypto from "node:crypto";
import { Effect } from "effect";
import type { PrefetchedXProfile } from "@app/common/features/page-interactions/handlers/types";
import { attempt } from "../../core/utils/attempt";
import { buildOAuth1AuthorizationHeader } from "../../core/utils/oauth1-authorization-header";
import { XSyncApiError } from "../utils/x-sync-api-error";
import type {
  XAccount,
  XAuth,
  XBookmarkFolder,
  XPageParams,
  XPostPage,
  XProfilePage,
  XRawRecord,
  XSyncApiServiceInterface,
} from "../types";

const API_BASE_URL = "https://api.x.com";

const POST_QUERY = {
  "tweet.fields":
    "author_id,created_at,entities,attachments,referenced_tweets,note_tweet,article",
  expansions:
    "author_id,attachments.media_keys,referenced_tweets.id,referenced_tweets.id.author_id",
  "user.fields": "name,username,profile_image_url,verified,verified_type",
  "media.fields":
    "type,url,preview_image_url,variants,duration_ms,width,height,alt_text",
};

const USER_FIELDS = "name,username,description,profile_image_url";

function asRecord(value: unknown): XRawRecord | null {
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? (value as XRawRecord)
    : null;
}

function asRecordArray(value: unknown): XRawRecord[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is XRawRecord => asRecord(entry) != null)
    : [];
}

function asOptionalString(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function asCount(value: unknown): number {
  return typeof value === "number" ? value : 0;
}

function toProfile(user: XRawRecord): PrefetchedXProfile | null {
  const id = asOptionalString(user.id);
  const name = asOptionalString(user.name);
  const username = asOptionalString(user.username);
  if (!id || !name || !username) {
    return null;
  }

  return {
    id,
    name,
    username,
    description: asOptionalString(user.description),
    profileImageUrl: asOptionalString(user.profile_image_url),
  };
}

function signatureMatches(expected: string, provided: string): boolean {
  const encoder = new TextEncoder();
  const expectedBytes = encoder.encode(expected);
  const providedBytes = encoder.encode(provided);
  return (
    expectedBytes.length === providedBytes.length &&
    crypto.timingSafeEqual(expectedBytes, providedBytes)
  );
}

/** X names the end of a limit window in seconds. */
function readRetryAt(response: Response): number | undefined {
  const reset = Number(response.headers.get("x-rate-limit-reset"));
  return response.status === 429 && reset > 0 ? reset * 1000 : undefined;
}

export class XSyncApiService implements XSyncApiServiceInterface {
  constructor(
    private readonly deps: {
      fetch: typeof globalThis.fetch;
      oauthClientId: string;
      oauthClientSecret: string;
      consumerSecret: string;
      bearerToken: string;
    },
  ) {}

  private authorizationHeader(
    auth: XAuth,
    method: string,
    url: URL,
    query: Record<string, string>,
  ): string {
    if (auth.kind === "oauth2") {
      return `Bearer ${auth.accessToken}`;
    }

    return buildOAuth1AuthorizationHeader(
      method,
      `${url.origin}${url.pathname}`,
      {
        oauth_consumer_key: auth.apiKey,
        oauth_nonce: crypto.randomBytes(16).toString("hex"),
        oauth_signature_method: "HMAC-SHA1",
        oauth_timestamp: `${Math.floor(Date.now() / 1000)}`,
        oauth_token: auth.accessToken,
        oauth_version: "1.0",
      },
      auth.apiKeySecret,
      auth.accessTokenSecret,
      query,
    );
  }

  private request(params: {
    method: "GET" | "POST" | "DELETE";
    path: string;
    auth: XAuth | "app";
    query?: Record<string, string>;
    body?: unknown;
  }): Effect.Effect<XRawRecord, unknown> {
    return attempt(async (signal) => {
      const query = params.query ?? {};
      const url = new URL(params.path, API_BASE_URL);
      for (const [key, value] of Object.entries(query)) {
        url.searchParams.set(key, value);
      }

      const response = await this.deps.fetch(url, {
        method: params.method,
        headers: {
          Authorization:
            params.auth === "app"
              ? `Bearer ${this.deps.bearerToken}`
              : this.authorizationHeader(
                  params.auth,
                  params.method,
                  url,
                  query,
                ),
          ...(params.body ? { "Content-Type": "application/json" } : {}),
        },
        ...(params.body ? { body: JSON.stringify(params.body) } : {}),
        signal,
      });
      const payload = asRecord(await response.json().catch(() => null)) ?? {};
      if (!response.ok) {
        const detail =
          asOptionalString(payload.detail) ??
          asOptionalString(payload.title) ??
          JSON.stringify(payload.errors ?? null);
        throw new XSyncApiError(
          `X API ${params.method} ${url.pathname} failed (${response.status}): ${detail}`,
          response.status,
          {
            credentialsRejected:
              response.status === 401 && params.auth !== "app",
            retryAt: readRetryAt(response),
          },
        );
      }

      return payload;
    });
  }

  /** Reads all pages of a list. */
  private requestList(
    path: string,
    auth: XAuth,
  ): Effect.Effect<XRawRecord[], unknown> {
    return Effect.gen({ self: this }, function* () {
      const records: XRawRecord[] = [];
      let paginationToken: string | undefined;
      do {
        const payload = yield* this.request({
          method: "GET",
          path,
          auth,
          query: {
            max_results: "100",
            ...(paginationToken ? { pagination_token: paginationToken } : {}),
          },
        });
        records.push(...asRecordArray(payload.data));
        paginationToken = asOptionalString(asRecord(payload.meta)?.next_token);
      } while (paginationToken);
      return records;
    });
  }

  private listPosts(
    path: string,
    params: XPageParams,
    extraQuery: Record<string, string> = {},
  ): Effect.Effect<XPostPage, unknown> {
    return this.request({
      method: "GET",
      path,
      auth: params.auth,
      query: {
        ...POST_QUERY,
        ...extraQuery,
        max_results: String(params.maxResults),
        ...(params.paginationToken
          ? { pagination_token: params.paginationToken }
          : {}),
      },
    }).pipe(
      Effect.map((payload) => {
        const includes = asRecord(payload.includes) ?? {};
        return {
          posts: asRecordArray(payload.data),
          includes: {
            users: asRecordArray(includes.users),
            media: asRecordArray(includes.media),
            tweets: asRecordArray(includes.tweets),
          },
          nextToken: asOptionalString(asRecord(payload.meta)?.next_token),
        };
      }),
    );
  }

  private listProfiles(
    path: string,
    params: XPageParams,
  ): Effect.Effect<XProfilePage, unknown> {
    return this.request({
      method: "GET",
      path,
      auth: params.auth,
      query: {
        "user.fields": USER_FIELDS,
        max_results: String(params.maxResults),
        ...(params.paginationToken
          ? { pagination_token: params.paginationToken }
          : {}),
      },
    }).pipe(
      Effect.map((payload) => ({
        profiles: asRecordArray(payload.data).flatMap((user) => {
          const profile = toProfile(user);
          return profile ? [profile] : [];
        }),
        nextToken: asOptionalString(asRecord(payload.meta)?.next_token),
      })),
    );
  }

  getAccount(auth: XAuth): Effect.Effect<XAccount, unknown> {
    return this.request({
      method: "GET",
      path: "/2/users/me",
      auth,
      query: { "user.fields": "public_metrics" },
    }).pipe(
      Effect.flatMap((payload) => {
        const user = asRecord(payload.data);
        const metrics = asRecord(user?.public_metrics);
        const id = asOptionalString(user?.id);
        const username = asOptionalString(user?.username);
        return id && username
          ? Effect.succeed({
              id,
              username,
              followersCount: asCount(metrics?.followers_count),
              followingCount: asCount(metrics?.following_count),
              likeCount: asCount(metrics?.like_count),
              postCount: asCount(metrics?.tweet_count),
            })
          : Effect.fail(new Error("X did not return the connected account"));
      }),
    );
  }

  refreshAccessToken(
    refreshToken: string,
  ): Effect.Effect<{ accessToken: string; refreshToken?: string }, unknown> {
    return attempt(async (signal) => {
      const { oauthClientId, oauthClientSecret } = this.deps;
      if (!oauthClientId || !oauthClientSecret) {
        throw new Error(
          "X_OAUTH_CLIENT_ID and X_OAUTH_CLIENT_SECRET are required for X sync",
        );
      }

      const response = await this.deps.fetch(`${API_BASE_URL}/2/oauth2/token`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${btoa(`${oauthClientId}:${oauthClientSecret}`)}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        }),
        signal,
      });
      const payload = asRecord(await response.json().catch(() => null));
      const accessToken = asOptionalString(payload?.access_token);
      if (!response.ok || !accessToken) {
        throw new XSyncApiError(
          `X token refresh failed (${response.status}): ${
            asOptionalString(payload?.error_description) ??
            asOptionalString(payload?.error) ??
            "no details"
          }`,
          response.status,
          {
            // X sends invalid_request for a used or revoked refresh token.
            // invalid_client means that Memex's own app is set up wrong.
            credentialsRejected:
              payload?.error === "invalid_request" ||
              payload?.error === "invalid_grant",
          },
        );
      }

      return {
        accessToken,
        refreshToken: asOptionalString(payload?.refresh_token),
      };
    });
  }

  listBookmarks(params: XPageParams): Effect.Effect<XPostPage, unknown> {
    return this.listPosts(`/2/users/${params.xUserId}/bookmarks`, params);
  }

  listLikedPosts(params: XPageParams): Effect.Effect<XPostPage, unknown> {
    return this.listPosts(`/2/users/${params.xUserId}/liked_tweets`, params);
  }

  listOwnPosts(
    params: XPageParams & { sinceId?: string },
  ): Effect.Effect<XPostPage, unknown> {
    return this.listPosts(`/2/users/${params.xUserId}/tweets`, params, {
      exclude: "replies",
      ...(params.sinceId ? { since_id: params.sinceId } : {}),
    });
  }

  listFollowing(params: XPageParams): Effect.Effect<XProfilePage, unknown> {
    return this.listProfiles(`/2/users/${params.xUserId}/following`, params);
  }

  listFollowers(params: XPageParams): Effect.Effect<XProfilePage, unknown> {
    return this.listProfiles(`/2/users/${params.xUserId}/followers`, params);
  }

  listBookmarkFolders(params: {
    auth: XAuth;
    xUserId: string;
  }): Effect.Effect<XBookmarkFolder[], unknown> {
    return this.requestList(
      `/2/users/${params.xUserId}/bookmarks/folders`,
      params.auth,
    ).pipe(
      Effect.map((folders) =>
        folders.flatMap((folder) => {
          const id = asOptionalString(folder.id);
          const name = asOptionalString(folder.name);
          return id && name ? [{ id, name }] : [];
        }),
      ),
    );
  }

  listBookmarkFolderPostIds(params: {
    auth: XAuth;
    xUserId: string;
    folderId: string;
  }): Effect.Effect<string[], unknown> {
    return this.requestList(
      `/2/users/${params.xUserId}/bookmarks/folders/${params.folderId}`,
      params.auth,
    ).pipe(
      Effect.map((posts) =>
        posts.flatMap((post) => asOptionalString(post.id) ?? []),
      ),
    );
  }

  createLikeSubscription(params: {
    auth: XAuth;
    xUserId: string;
    webhookId: string;
  }): Effect.Effect<string, unknown> {
    return this.request({
      method: "POST",
      path: "/2/activity/subscriptions",
      auth: params.auth,
      body: {
        event_type: "like.create",
        filter: { user_id: params.xUserId, direction: "outbound" },
        webhook_id: params.webhookId,
      },
    }).pipe(
      Effect.flatMap((payload) => {
        const subscriptionId = asOptionalString(
          asRecord(asRecord(payload.data)?.subscription)?.subscription_id,
        );
        return subscriptionId
          ? Effect.succeed(subscriptionId)
          : Effect.fail(new Error("X did not return a like subscription id"));
      }),
    );
  }

  deleteSubscription(params: {
    subscriptionId: string;
    appAuth?: XAuth;
  }): Effect.Effect<void, unknown> {
    return this.request({
      method: "DELETE",
      path: `/2/activity/subscriptions/${params.subscriptionId}`,
      auth: params.appAuth ?? "app",
    }).pipe(Effect.asVoid);
  }

  listWebhooks(
    appAuth: XAuth,
  ): Effect.Effect<{ id: string; url: string }[], unknown> {
    return this.request({
      method: "GET",
      path: "/2/webhooks",
      auth: appAuth,
    }).pipe(
      Effect.map((payload) =>
        asRecordArray(payload.data).flatMap((webhook) => {
          const id = asOptionalString(webhook.id);
          const url = asOptionalString(webhook.url);
          return id && url ? [{ id, url }] : [];
        }),
      ),
    );
  }

  // X calls the URL with a CRC check before it answers, so the endpoint must
  // already be able to find the owning connection.
  createWebhook(params: {
    appAuth: XAuth;
    url: string;
  }): Effect.Effect<string, unknown> {
    return this.request({
      method: "POST",
      path: "/2/webhooks",
      auth: params.appAuth,
      body: { url: params.url },
    }).pipe(
      Effect.flatMap((payload) => {
        const webhookId = asOptionalString(asRecord(payload.data)?.id);
        return webhookId
          ? Effect.succeed(webhookId)
          : Effect.fail(new Error("X did not return a webhook id"));
      }),
    );
  }

  deleteWebhook(params: {
    appAuth: XAuth;
    webhookId: string;
  }): Effect.Effect<void, unknown> {
    return this.request({
      method: "DELETE",
      path: `/2/webhooks/${params.webhookId}`,
      auth: params.appAuth,
    }).pipe(Effect.asVoid);
  }

  private signWebhookValue(value: string, consumerSecret?: string): string {
    return crypto
      .createHmac("sha256", consumerSecret ?? this.deps.consumerSecret)
      .update(value)
      .digest("base64");
  }

  getWebhookCrcResponseToken(
    crcToken: string,
    consumerSecret?: string,
  ): string {
    return `sha256=${this.signWebhookValue(crcToken, consumerSecret)}`;
  }

  verifyWebhookSignature(params: {
    rawBody: string;
    signature: string | null;
    consumerSecret?: string;
  }): boolean {
    const provided = params.signature?.replace(/^sha256=/i, "").trim();
    return (
      !!provided &&
      signatureMatches(
        this.signWebhookValue(params.rawBody, params.consumerSecret),
        provided,
      )
    );
  }
}
