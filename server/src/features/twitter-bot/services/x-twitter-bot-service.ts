import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Effect } from "effect";
import crypto from "node:crypto";
import { buildOAuth1AuthorizationHeader } from "../../core/utils/oauth1-authorization-header";

import type { CreatePostParams, TwitterBotServiceInterface } from "./types";

function toBase64UrlDigest(value: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(value).digest("base64");
}

function generateNonce(): string {
  return crypto.randomBytes(16).toString("hex");
}

function normalizeSignatureHeader(value: string | null): string {
  if (!value) {
    return "";
  }

  return value.replace(/^sha256=/i, "").trim();
}

export class XTwitterBotService implements TwitterBotServiceInterface {
  constructor(
    private readonly deps: {
      logger: LoggerServiceInterface;
      webhookSecret: string;
      apiKey: string;
      apiKeySecret: string;
      accessToken: string;
      accessTokenSecret: string;
      apiBaseUrl?: string;
      dryRun?: boolean;
      requestTimeoutMs?: number;
    },
  ) {}

  private getWebhookSigningSecret(): string {
    const apiKeySecret = this.deps.apiKeySecret?.trim();
    if (apiKeySecret) {
      return apiKeySecret;
    }

    const legacyWebhookSecret = this.deps.webhookSecret?.trim();
    if (legacyWebhookSecret) {
      return legacyWebhookSecret;
    }

    throw new Error(
      "Twitter bot webhook signing secret is required (TWITTER_BOT_API_KEY_SECRET or TWITTER_BOT_WEBHOOK_SECRET)",
    );
  }

  private requireConfigValue(
    value: string | undefined,
    envName: string,
  ): string {
    const normalizedValue = value?.trim();
    if (!normalizedValue) {
      throw new Error(`Missing required Twitter bot config: ${envName}`);
    }

    return normalizedValue;
  }

  // CRC and event signatures share one key and one computation, as X requires,
  // so a CRC reply for a would-be event body would be a valid event signature.
  // Every event body that can act is a JSON object and so contains "{"; X
  // documents no token format, so this is the narrowest safe refusal.
  getWebhookCrcResponseToken(crcToken: string): string | null {
    if (crcToken.includes("{")) {
      return null;
    }

    return `sha256=${toBase64UrlDigest(crcToken, this.getWebhookSigningSecret())}`;
  }

  verifyWebhookSignature(
    rawBody: string,
    signatureHeader: string | null,
  ): boolean {
    const expectedSignature = toBase64UrlDigest(
      rawBody,
      this.getWebhookSigningSecret(),
    );
    const providedSignature = normalizeSignatureHeader(signatureHeader);
    if (!providedSignature) {
      return false;
    }

    const encoder = new TextEncoder();
    const expectedBuffer = encoder.encode(expectedSignature);
    const providedBuffer = encoder.encode(providedSignature);
    if (expectedBuffer.length !== providedBuffer.length) {
      return false;
    }

    return crypto.timingSafeEqual(expectedBuffer, providedBuffer);
  }

  /** X keeps a post that it accepted, so the request is never interrupted or repeated. */
  createPost(params: CreatePostParams): Effect.Effect<{ id: string }, unknown> {
    return Effect.gen({ self: this }, function* () {
      const request = yield* Effect.try({
        try: () => this.buildCreatePostRequest(params),
        catch: (error) => error,
      });

      if (this.deps.dryRun) {
        this.deps.logger.info("Twitter bot dry run skipped createPost", {
          inReplyToTweetId: params.inReplyToTweetId,
        });

        return {
          id: `dry-run-${crypto.randomUUID()}`,
        };
      }

      const timeoutMs = this.deps.requestTimeoutMs ?? 15_000;
      const signal = AbortSignal.timeout(timeoutMs);
      const send = <A>(work: () => Promise<A>) =>
        Effect.tryPromise({
          try: work,
          catch: (error) =>
            signal.aborted
              ? new Error(
                  `Twitter bot createPost request timed out after ${timeoutMs}ms`,
                )
              : error,
        });

      const response = yield* send(() =>
        fetch(request.url, { ...request.init, signal }),
      );
      if (!response.ok) {
        const errorText = yield* send(() => response.text());
        return yield* Effect.fail(
          new Error(
            `Failed to create X post (status ${response.status}): ${errorText}`,
          ),
        );
      }

      const payload = (yield* send(() => response.json())) as {
        data?: { id?: unknown };
      } | null;
      const postId = payload?.data?.id;
      if (typeof postId !== "string" || postId.trim().length === 0) {
        return yield* Effect.fail(
          new Error("X create post response did not include a tweet ID"),
        );
      }

      return { id: postId.trim() };
    }).pipe(Effect.uninterruptible);
  }

  private buildCreatePostRequest(params: CreatePostParams): {
    url: string;
    init: RequestInit;
  } {
    const apiBaseUrl = this.deps.apiBaseUrl?.trim() || "https://api.x.com";
    const requestUrl = `${apiBaseUrl.replace(/\/$/, "")}/2/tweets`;
    const apiKey = this.requireConfigValue(
      this.deps.apiKey,
      "TWITTER_BOT_API_KEY",
    );
    const apiKeySecret = this.requireConfigValue(
      this.deps.apiKeySecret,
      "TWITTER_BOT_API_KEY_SECRET",
    );
    const accessToken = this.requireConfigValue(
      this.deps.accessToken,
      "TWITTER_BOT_ACCESS_TOKEN",
    );
    const accessTokenSecret = this.requireConfigValue(
      this.deps.accessTokenSecret,
      "TWITTER_BOT_ACCESS_TOKEN_SECRET",
    );
    const oauthParams = {
      oauth_consumer_key: apiKey,
      oauth_nonce: generateNonce(),
      oauth_signature_method: "HMAC-SHA1",
      oauth_timestamp: `${Math.floor(Date.now() / 1000)}`,
      oauth_token: accessToken,
      oauth_version: "1.0",
    };

    const authorization = buildOAuth1AuthorizationHeader(
      "POST",
      requestUrl,
      oauthParams,
      apiKeySecret,
      accessTokenSecret,
    );
    const body = {
      text: params.text,
      ...(params.inReplyToTweetId
        ? {
            reply: {
              in_reply_to_tweet_id: params.inReplyToTweetId,
            },
          }
        : {}),
    };

    return {
      url: requestUrl,
      init: {
        method: "POST",
        headers: {
          Authorization: authorization,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      },
    };
  }
}
