import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TwitterBotBackgroundTaskServiceInterface } from "../services/types";
import { backgroundWorkerServiceAuth } from "../../core/utils/background-worker-service-auth";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { call, callWrite, catchFailure } from "../utils/bot-effects";
import { callInternalCloudFunction } from "../utils/internal-call-cloud-function";
import type {
  TwitterBotBackendDeps,
  TwitterBotMentionRow,
  TwitterBotMentionWebhookEvent,
} from "../types";

type V2MentionPayload = {
  data?: unknown;
  includes?: {
    users?: Array<{
      id?: unknown;
      username?: unknown;
      name?: unknown;
    }>;
  };
};

type MentionEntity = {
  username?: unknown;
  screen_name?: unknown;
};

type AccountActivityPayload = {
  tweet_create_events?: Array<{
    id_str?: unknown;
    text?: unknown;
    in_reply_to_status_id?: unknown;
    in_reply_to_status_id_str?: unknown;
    in_reply_to_user_id?: unknown;
    in_reply_to_user_id_str?: unknown;
    in_reply_to_screen_name?: unknown;
    entities?: {
      user_mentions?: MentionEntity[];
    };
    user?: {
      id_str?: unknown;
      screen_name?: unknown;
      name?: unknown;
    };
  }>;
};

type ProcessTwitterMentionPayload = {
  tweetId: string;
  mentionText?: string;
  inReplyToTweetId?: string | null;
  twitterUserId?: string;
  twitterHandle?: string;
  twitterName?: string | null;
  webhookStartedAt?: number;
};

type TwitterBotWebhookDeps = {
  storage: Pick<TwitterBotBackendDeps["storage"], "twitterBot">;
  services: Pick<
    TwitterBotBackendDeps["services"],
    "twitter" | "twitterBot" | "cloudFunctions" | "backendSentry" | "logger"
  >;
  backgroundTask: TwitterBotBackgroundTaskServiceInterface;
  parseTweetPayload(
    payload: unknown,
    tweetId: string,
  ): {
    author_handle?: string | null;
    author_name?: string | null;
  };
  config: {
    botHandle: string;
    botUserId: string | null;
    workerToken: string | undefined;
    debugWebhook: boolean;
  };
};

function normalizeString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

function persistMentionWebhookReceipt(params: {
  deps: TwitterBotWebhookDeps;
  event: TwitterBotMentionWebhookEvent;
}): Effect.Effect<void, unknown> {
  const { event } = params;
  const { twitterBot } = params.deps.storage;
  return Effect.gen(function* () {
    const existingRow = yield* twitterBot.loadMentionReceipt(event.tweetId);

    if (!existingRow?.id) {
      yield* twitterBot.upsertMentionReceipt(
        {
          tweet_id: event.tweetId,
          mention_text: event.text,
          in_reply_to_tweet_id: event.inReplyToTweetId ?? null,
          twitter_user_id: event.twitterUserId,
          twitter_handle: event.twitterHandle,
          status: "received",
          failure_reason: null,
        },
        { ignoreDuplicates: true },
      );

      return;
    }

    const receiptUpdates: {
      mention_text?: string;
      in_reply_to_tweet_id?: string | null;
      twitter_user_id?: string;
      twitter_handle?: string;
    } = {};

    if (!normalizeString(existingRow.mention_text)) {
      receiptUpdates.mention_text = event.text;
    }
    if (
      existingRow.in_reply_to_tweet_id == null &&
      event.inReplyToTweetId !== undefined
    ) {
      receiptUpdates.in_reply_to_tweet_id = event.inReplyToTweetId;
    }
    if (!normalizeString(existingRow.twitter_user_id)) {
      receiptUpdates.twitter_user_id = event.twitterUserId;
    }
    if (!normalizeString(existingRow.twitter_handle)) {
      receiptUpdates.twitter_handle = event.twitterHandle;
    }

    if (Object.keys(receiptUpdates).length === 0) {
      return;
    }

    yield* twitterBot.updateMentionReceipt(existingRow.id, receiptUpdates);
  });
}

function normalizeTwitterHandle(
  value: string | null | undefined,
): string | null {
  const normalized = normalizeString(value);
  if (!normalized) {
    return null;
  }

  return normalized.replace(/^@+/, "").toLowerCase();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasDirectTextMention(text: string, handle: string): boolean {
  const mentionPattern = new RegExp(
    `(^|[^A-Za-z0-9_])@${escapeRegExp(handle)}(?![A-Za-z0-9_])`,
    "i",
  );

  return mentionPattern.test(text);
}

function isTwitterBotIdentity(params: {
  config: TwitterBotWebhookDeps["config"];
  twitterUserId?: string | null;
  twitterHandle?: string | null;
}): boolean {
  const { botHandle, botUserId } = params.config;
  const normalizedHandle = normalizeTwitterHandle(params.twitterHandle);

  if (normalizedHandle === botHandle) {
    return true;
  }

  return (
    botUserId != null && normalizeString(params.twitterUserId) === botUserId
  );
}

function getIgnoredMentionReason(
  event: TwitterBotMentionWebhookEvent,
  config: TwitterBotWebhookDeps["config"],
): string | null {
  const { botHandle } = config;
  if (!hasDirectTextMention(event.text, botHandle)) {
    return "missing_direct_text_mention";
  }

  if (
    isTwitterBotIdentity({
      config,
      twitterUserId: event.twitterUserId,
      twitterHandle: event.twitterHandle,
    })
  ) {
    return "self_authored_post";
  }

  if (
    isTwitterBotIdentity({
      config,
      twitterUserId: event.replyTargetTwitterUserId ?? null,
      twitterHandle: event.replyTargetTwitterHandle ?? null,
    })
  ) {
    return "reply_under_bot_post";
  }

  return null;
}

function resolveV2MentionAuthor(params: {
  deps: TwitterBotWebhookDeps;
  tweetId: string;
  twitterHandle: string | null;
  twitterName: string | null;
}): Effect.Effect<{
  twitterHandle: string | null;
  twitterName: string | null;
}> {
  const { deps, tweetId, twitterHandle, twitterName } = params;
  if (twitterHandle) {
    return Effect.succeed({ twitterHandle, twitterName });
  }

  return call(async () => {
    const parsedTweet = deps.parseTweetPayload(
      await deps.services.twitter.fetchTweet(tweetId),
      tweetId,
    );

    return {
      twitterHandle: normalizeString(parsedTweet.author_handle),
      twitterName: twitterName ?? normalizeString(parsedTweet.author_name),
    };
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        deps.services.backendSentry.captureException(error, {
          context: "twitter-bot:webhook:resolve-mention-author",
          extras: { tweetId },
        });
        return { twitterHandle, twitterName };
      }),
    ),
  );
}

function extractV2WebhookEvents(
  payload: V2MentionPayload,
  deps: TwitterBotWebhookDeps,
): Effect.Effect<TwitterBotMentionWebhookEvent[]> {
  return Effect.gen(function* () {
    const usersById = new Map(
      (payload.includes?.users ?? [])
        .map((user) => {
          const id = normalizeString(user.id);
          if (!id) {
            return null;
          }
          return [
            id,
            {
              handle: normalizeString(user.username),
              name: normalizeString(user.name),
            },
          ] as const;
        })
        .filter(
          (
            entry,
          ): entry is readonly [
            string,
            { handle: string | null; name: string | null },
          ] => entry != null,
        ),
    );

    const entries = Array.isArray(payload.data) ? payload.data : [payload.data];
    const events: TwitterBotMentionWebhookEvent[] = [];

    for (const entry of entries) {
      if (!entry || typeof entry !== "object") {
        continue;
      }

      const tweetId = normalizeString((entry as { id?: unknown }).id);
      const text = normalizeString((entry as { text?: unknown }).text);
      const inReplyToTweetId = normalizeString(
        (entry as { in_reply_to_tweet_id?: unknown }).in_reply_to_tweet_id,
      );
      const inReplyToTwitterUserId = normalizeString(
        (entry as { in_reply_to_user_id?: unknown }).in_reply_to_user_id,
      );
      const twitterUserId = normalizeString(
        (entry as { author_id?: unknown }).author_id,
      );
      const mentionedHandles = (
        (
          entry as {
            entities?: {
              mentions?: MentionEntity[];
            };
          }
        ).entities?.mentions ?? []
      )
        .map(
          (mention) =>
            normalizeString(mention.username) ??
            normalizeString(mention.screen_name),
        )
        .filter((handle): handle is string => !!handle);
      const author = twitterUserId ? usersById.get(twitterUserId) : null;
      const replyTarget = inReplyToTwitterUserId
        ? usersById.get(inReplyToTwitterUserId)
        : null;
      if (!tweetId || !text || !twitterUserId) {
        continue;
      }

      const resolvedAuthor = yield* resolveV2MentionAuthor({
        deps,
        tweetId,
        twitterHandle: author?.handle ?? null,
        twitterName: author?.name ?? null,
      });

      if (!resolvedAuthor.twitterHandle) {
        continue;
      }

      events.push({
        tweetId,
        text,
        inReplyToTweetId,
        replyTargetTwitterUserId: inReplyToTwitterUserId,
        replyTargetTwitterHandle: replyTarget?.handle ?? null,
        twitterUserId,
        twitterHandle: resolvedAuthor.twitterHandle,
        twitterName: resolvedAuthor.twitterName,
        mentionedHandles,
      });
    }

    return events;
  });
}

function extractAccountActivityEvents(
  payload: AccountActivityPayload,
): TwitterBotMentionWebhookEvent[] {
  return (payload.tweet_create_events ?? []).flatMap((event) => {
    const tweetId = normalizeString(event.id_str);
    const text = normalizeString(event.text);
    const inReplyToTweetId =
      normalizeString(event.in_reply_to_status_id_str) ??
      normalizeString(event.in_reply_to_status_id);
    const inReplyToTwitterUserId =
      normalizeString(event.in_reply_to_user_id_str) ??
      normalizeString(event.in_reply_to_user_id);
    const inReplyToScreenName = normalizeString(event.in_reply_to_screen_name);
    const twitterUserId = normalizeString(event.user?.id_str);
    const twitterHandle = normalizeString(event.user?.screen_name);
    const mentionedHandles = (event.entities?.user_mentions ?? [])
      .map(
        (mention) =>
          normalizeString(mention.screen_name) ??
          normalizeString(mention.username),
      )
      .filter((handle): handle is string => !!handle);
    if (!tweetId || !text || !twitterUserId || !twitterHandle) {
      return [];
    }

    return [
      {
        tweetId,
        text,
        inReplyToTweetId,
        replyTargetTwitterUserId: inReplyToTwitterUserId,
        replyTargetTwitterHandle: inReplyToScreenName,
        twitterUserId,
        twitterHandle,
        twitterName: normalizeString(event.user?.name),
        mentionedHandles,
      },
    ];
  });
}

function extractWebhookEvents(
  payload: unknown,
  deps: TwitterBotWebhookDeps,
): Effect.Effect<TwitterBotMentionWebhookEvent[]> {
  if (!payload || typeof payload !== "object") {
    return Effect.succeed([]);
  }

  return extractV2WebhookEvents(payload as V2MentionPayload, deps).pipe(
    Effect.map((v2Events) =>
      v2Events.length > 0
        ? v2Events
        : extractAccountActivityEvents(payload as AccountActivityPayload),
    ),
  );
}

function normalizeDispatchErrorMessage(error: unknown): string {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : JSON.stringify(error);

  return message && message.length > 0
    ? message.slice(0, 1_000)
    : "Failed to dispatch process-twitter-mention";
}

function invokeProcessTwitterMentionFunction(params: {
  deps: TwitterBotWebhookDeps;
  payload: ProcessTwitterMentionPayload;
}): Effect.Effect<void, unknown> {
  const workerToken = params.deps.config.workerToken;
  if (!workerToken) {
    return Effect.fail(
      new Error(`Missing ${backgroundWorkerServiceAuth.envVar}`),
    );
  }

  // Sent without an Authorization header: the worker from before the
  // worker-token release rejects the SDK's project-key bearer, and the
  // current worker only reads the token. One request works with both, so
  // this webhook can ship before the worker.
  return callWrite(() =>
    callInternalCloudFunction(params.deps.services.cloudFunctions, {
      functionName: "process-twitter-mention",
      data: params.payload,
      headers: {
        "x-relay-async": "true",
        [backgroundWorkerServiceAuth.headerName]: workerToken,
      },
    }),
  ).pipe(Effect.asVoid);
}

function scheduleProcessTwitterMention(params: {
  deps: TwitterBotWebhookDeps;
  payload: ProcessTwitterMentionPayload;
}): Effect.Effect<void, unknown> {
  const { services, storage } = params.deps;
  const { tweetId } = params.payload;
  return invokeProcessTwitterMentionFunction(params).pipe(
    Effect.catch((error) =>
      Effect.gen(function* () {
        services.backendSentry.captureException(error, {
          context: "twitter-bot:webhook:schedule-process-twitter-mention",
          extras: {
            tweetId,
            deliveryMethod: "function-invoke",
          },
        });
        yield* storage.twitterBot
          .markMentionDispatchFailed(
            tweetId,
            normalizeDispatchErrorMessage(error),
          )
          .pipe(
            Effect.catch((updateError) =>
              Effect.sync(() => {
                services.backendSentry.captureException(updateError, {
                  context:
                    "twitter-bot:webhook:schedule-process-twitter-mention-mark-failed",
                  extras: { tweetId },
                });
                services.logger.error(
                  "Error marking twitter bot mention dispatch failure",
                  { error: updateError },
                );
              }),
            ),
          );
        services.logger.error(
          "Error triggering process-twitter-mention from twitter-bot-webhook",
          { error },
        );
      }),
    ),
  );
}

/** The runtime owns the dispatch, so it does not stop with the webhook request. */
function scheduleProcessTwitterMentionInBackground(params: {
  deps: TwitterBotWebhookDeps;
  payload: ProcessTwitterMentionPayload;
}): void {
  params.deps.backgroundTask.waitUntil(
    runBoundaryEffect(
      scheduleProcessTwitterMention(params).pipe(
        catchFailure((error) =>
          Effect.sync(() =>
            params.deps.services.logger.error(
              "Unexpected error dispatching process-twitter-mention in background",
              { error },
            ),
          ),
        ),
      ),
    ),
  );
}

function processWebhook(
  params: { payload: unknown; webhookStartedAt: number },
  deps: TwitterBotWebhookDeps,
): Effect.Effect<{ ok: true; processedMentions: number }, unknown> {
  const { payload, webhookStartedAt } = params;
  return Effect.gen(function* () {
    const extractedMentionEvents = yield* extractWebhookEvents(payload, deps);
    const mentionEvents = extractedMentionEvents.filter(
      (event) => !getIgnoredMentionReason(event, deps.config),
    );
    if (deps.config.debugWebhook) {
      deps.services.logger.debug(
        "Twitter bot webhook extracted mention events",
        {
          mentionCount: mentionEvents.length,
        },
      );
    }

    for (const mentionEvent of mentionEvents) {
      yield* persistMentionWebhookReceipt({
        deps,
        event: mentionEvent,
      });

      scheduleProcessTwitterMentionInBackground({
        deps,
        payload: {
          tweetId: mentionEvent.tweetId,
          mentionText: mentionEvent.text,
          inReplyToTweetId: mentionEvent.inReplyToTweetId ?? null,
          twitterUserId: mentionEvent.twitterUserId,
          twitterHandle: mentionEvent.twitterHandle,
          twitterName: mentionEvent.twitterName ?? null,
          webhookStartedAt,
        },
      });
    }

    return {
      ok: true as const,
      processedMentions: mentionEvents.length,
    };
  });
}

export class TwitterBotWebhookLogic extends Logic<
  TwitterBotWebhookDeps,
  Record<string, never>
> {
  constructor(deps: TwitterBotWebhookDeps) {
    super({ deps, initialState: {} });
  }

  getCrcResponseToken(crcToken: string): string | null {
    return this.deps.services.twitterBot.getWebhookCrcResponseToken(crcToken);
  }

  verifySignature(rawBody: string, signatureHeader: string | null): boolean {
    return this.deps.services.twitterBot.verifyWebhookSignature(
      rawBody,
      signatureHeader,
    );
  }

  execute(params: { payload: unknown; webhookStartedAt: number }) {
    return processWebhook(params, this.deps);
  }
}
