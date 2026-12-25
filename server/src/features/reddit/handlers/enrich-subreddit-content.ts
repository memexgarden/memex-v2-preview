import { Effect } from "effect";
import type {
  AvatarMediaEntry,
  BannerMediaEntry,
  SubredditContentEntity,
} from "@app/common/features/page-interactions/types";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, databaseStep } from "../../core/utils/attempt";
import {
  runEnrichment,
  type EnrichContentResult,
  type EnrichmentPlan,
  type EnrichmentStopOptions,
} from "../../core/utils/deferred-enrichment";
import type { RedditContentEnrichmentCollaborators } from "../utils/content-enrichment";

type EnrichSubredditContentInput = {
  entity_id?: string;
  waitForEnrichment?: boolean;
};

type SubredditProfileMediaEntry = AvatarMediaEntry | BannerMediaEntry;

function toSubredditMetadata(
  metadata: unknown,
): Partial<SubredditContentEntity> {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return {};
  }

  return metadata as Partial<SubredditContentEntity>;
}

function trimToUndefined(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function removeImageUrlQueryString(value: unknown): string | undefined {
  const trimmed = trimToUndefined(value);
  if (!trimmed) {
    return undefined;
  }

  const normalizedInput = trimmed.startsWith("//")
    ? `https:${trimmed}`
    : trimmed;
  try {
    const url = new URL(normalizedInput);
    url.search = "";
    return url.toString();
  } catch {
    return normalizedInput.split("?")[0] || undefined;
  }
}

function resolveSubredditAssetId(params: {
  metadata: Partial<SubredditContentEntity>;
}): string | undefined {
  const directId = trimToUndefined(params.metadata.subreddit_id);
  if (directId) {
    return directId;
  }

  const externalId = trimToUndefined(params.metadata.external_id);
  if (externalId?.startsWith("subreddit:")) {
    const [, subredditName] = externalId.split(":");
    const normalizedName = trimToUndefined(subredditName);
    if (normalizedName) {
      return `t5_${normalizedName.toLowerCase()}`;
    }
  }

  const subredditName = trimToUndefined(params.metadata.subreddit_name);
  if (subredditName) {
    return `t5_${subredditName.toLowerCase()}`;
  }

  return undefined;
}

function resolveSubredditHandle(
  metadata: Partial<SubredditContentEntity>,
): string | undefined {
  const subredditName = trimToUndefined(metadata.subreddit_name);
  if (subredditName) {
    return subredditName.replace(/^r\//i, "");
  }

  const externalId = trimToUndefined(metadata.external_id);
  if (externalId?.startsWith("subreddit:")) {
    const [, externalSubredditName] = externalId.split(":");
    return trimToUndefined(externalSubredditName);
  }

  const url = trimToUndefined(metadata.url);
  if (url) {
    const match = url.match(/\/r\/([^/?#]+)/i);
    return trimToUndefined(match?.[1]);
  }

  return undefined;
}

function buildSubredditUnavatarUrl(
  buildUnavatarUrl: FunctionHandlerDeps["socialProfileAssetsWorkflow"]["buildUnavatarUrl"],
  metadata: Partial<SubredditContentEntity>,
): string | undefined {
  const subredditHandle = resolveSubredditHandle(metadata);
  if (!subredditHandle) {
    return undefined;
  }

  return buildUnavatarUrl({
    network: "reddit",
    handle: subredditHandle,
  });
}

function getSubredditImageAssetPath(params: {
  subredditId: string;
  mediaType: "avatar" | "banner";
}): string {
  if (params.mediaType === "avatar") {
    return `avatars/reddit/${params.subredditId}`;
  }
  return `banners/reddit/${params.subredditId}`;
}

function normalizeSubredditProfileMediaEntry(params: {
  entry: SubredditProfileMediaEntry;
  subredditId: string;
}): SubredditProfileMediaEntry {
  const { original_url: originalUrl, ...rest } = params.entry;
  const normalizedOriginalUrl = removeImageUrlQueryString(originalUrl);

  return {
    ...rest,
    asset_id: params.subredditId,
    ...(normalizedOriginalUrl ? { original_url: normalizedOriginalUrl } : {}),
  } as SubredditProfileMediaEntry;
}

function hasSubredditProfileMediaChanged(params: {
  before: SubredditProfileMediaEntry;
  after: SubredditProfileMediaEntry;
}): boolean {
  return (
    params.before.asset_id !== params.after.asset_id ||
    removeImageUrlQueryString(params.before.original_url) !==
      params.after.original_url
  );
}

function toSubredditProfileMediaEntries(
  media: unknown,
): SubredditProfileMediaEntry[] {
  if (!Array.isArray(media)) {
    return [];
  }

  return media.filter(
    (entry): entry is SubredditProfileMediaEntry =>
      !!entry &&
      typeof entry === "object" &&
      !Array.isArray(entry) &&
      ((entry as { type?: unknown }).type === "avatar" ||
        (entry as { type?: unknown }).type === "banner"),
  );
}

function addSubredditAvatarFallback(params: {
  media: SubredditProfileMediaEntry[];
  subredditId: string;
  avatarUrl?: string;
}): SubredditProfileMediaEntry[] {
  const avatarUrl = params.avatarUrl;
  if (!avatarUrl) {
    return params.media;
  }

  let hasAvatar = false;
  const media = params.media.map((entry) => {
    if (entry.type !== "avatar") {
      return entry;
    }

    hasAvatar = true;
    if (trimToUndefined(entry.original_url)) {
      return entry;
    }

    return {
      ...entry,
      asset_id: entry.asset_id ?? params.subredditId,
      original_url: avatarUrl,
    };
  });

  if (hasAvatar) {
    return media;
  }

  return [
    {
      type: "avatar",
      asset_id: params.subredditId,
      original_url: avatarUrl,
    },
    ...media,
  ];
}

function buildSubredditOutput(params: {
  rowId: string;
  metadata: Partial<SubredditContentEntity>;
  updated: boolean;
  message?: string;
  includeEntity?: boolean;
}): EnrichContentOutput {
  return {
    success: true,
    updated: params.updated,
    message: params.message,
    ...(params.includeEntity
      ? {
          entity: {
            ...params.metadata,
            id: params.rowId,
            type: "subreddit",
          } as SubredditContentEntity,
        }
      : {}),
  };
}

function analyzeSubredditMedia(params: {
  deps: FunctionHandlerDeps;
  contentEnrichment: RedditContentEnrichmentCollaborators;
  media: SubredditProfileMediaEntry[];
  subredditId: string;
  entityId: string;
}): Effect.Effect<{ media: SubredditProfileMediaEntry[]; updated: boolean }> {
  const { deps, contentEnrichment, subredditId } = params;
  return Effect.gen(function* () {
    let updated = false;
    const describe = (
      before: SubredditProfileMediaEntry,
    ): Effect.Effect<SubredditProfileMediaEntry> => {
      const entry = normalizeSubredditProfileMediaEntry({
        entry: before,
        subredditId,
      });
      if (hasSubredditProfileMediaChanged({ before, after: entry })) {
        updated = true;
      }
      const sourceUrl = entry.original_url;
      if (
        !deps.services.openRouter ||
        entry.description?.trim().length ||
        !sourceUrl?.trim()
      ) {
        return Effect.succeed(entry);
      }
      return attempt(async (signal) =>
        deps.imageAnalysisWorkflow.analyzeRemoteImageForIndexing(
          { sourceUrl },
          { signal },
        ),
      ).pipe(
        Effect.map((description) => {
          if (!description) return entry;
          updated = true;
          return { ...entry, description };
        }),
        // One image that fails does not lose the paid result of another.
        Effect.catch((error) =>
          Effect.sync(() => {
            deps.services.logger.error("Failed to analyze subreddit image", {
              imageType: entry.type,
              subredditId,
              error,
            });
            contentEnrichment.reportAsyncEnrichmentIssue({
              backendSentry: deps.services.backendSentry,
              error,
              contentType: "subreddit",
              stage: "analyze-image",
              entityId: params.entityId,
              userId: deps.userId,
              extras: { subredditId, mediaType: entry.type },
            });
            return entry;
          }),
        ),
      );
    };

    const media = yield* Effect.forEach(params.media, describe, {
      concurrency: "unbounded",
    });
    return { media, updated };
  });
}

function persistSubredditMedia(params: {
  deps: FunctionHandlerDeps;
  media: SubredditProfileMediaEntry[];
  subredditId: string;
  avatarFallbackUrl?: string;
}): Effect.Effect<boolean> {
  const { deps, subredditId } = params;
  const profileAssets = deps.socialProfileAssetsWorkflow;
  const store = (media: SubredditProfileMediaEntry): Effect.Effect<boolean> => {
    if (!trimToUndefined(media.original_url)) return Effect.succeed(false);
    const assetPath = getSubredditImageAssetPath({
      subredditId,
      mediaType: media.type,
    });
    return Effect.gen(function* () {
      const isStored = yield* attempt(async () =>
        profileAssets.hasStoredImageAssetPath({
          deps,
          assetPath,
          contentType: "image/webp",
        }),
      );
      if (isStored) return false;
      yield* attempt(async () =>
        profileAssets.uploadRemoteProfileImageAssetFromSources({
          deps,
          sourceUrls: [
            media.original_url,
            media.type === "avatar" ? params.avatarFallbackUrl : undefined,
          ],
          assetPath,
          processing: { format: "webp" },
        }),
      );
      return true;
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          deps.services.logger.error("Failed to upload subreddit image", {
            imageType: media.type,
            subredditId,
            error,
          });
          return false;
        }),
      ),
    );
  };
  return Effect.map(
    Effect.forEach(params.media, store, { concurrency: "unbounded" }),
    (stored) => stored.some(Boolean),
  );
}

export async function enrichSubredditContent(
  payload: EnrichSubredditContentInput & { waitForEnrichment: true },
  deps: FunctionHandlerDeps,
  contentEnrichment: RedditContentEnrichmentCollaborators,
  options?: EnrichmentStopOptions,
): Promise<EnrichContentResult>;
export async function enrichSubredditContent(
  payload: EnrichSubredditContentInput,
  deps: FunctionHandlerDeps,
  contentEnrichment: RedditContentEnrichmentCollaborators,
  options?: EnrichmentStopOptions,
): Promise<EnrichContentOutput>;
export async function enrichSubredditContent(
  payload: EnrichSubredditContentInput,
  deps: FunctionHandlerDeps,
  contentEnrichment: RedditContentEnrichmentCollaborators,
  options?: EnrichmentStopOptions,
): Promise<EnrichContentResult> {
  return runEnrichment(
    prepareSubredditEnrichment(payload, deps, contentEnrichment),
    {
      waitForEnrichment: payload.waitForEnrichment,
      ...options,
      createResult: contentEnrichment.createDeferredEnrichContentResult,
    },
  );
}

function prepareSubredditEnrichment(
  payload: EnrichSubredditContentInput,
  deps: FunctionHandlerDeps,
  contentEnrichment: RedditContentEnrichmentCollaborators,
): Effect.Effect<EnrichContentOutput | EnrichmentPlan, unknown> {
  return Effect.gen(function* () {
    const entityId = payload.entity_id?.trim();
    if (!entityId) {
      return {
        success: true,
        updated: false,
        message: "No-op: missing entity_id",
      };
    }

    const row = yield* attempt(async () =>
      deps.storage.reddit.getSubredditContentEntity(entityId),
    );
    if (!row || row.type !== "subreddit") {
      return {
        success: true,
        updated: false,
        message: "No-op: subreddit entity not found",
      };
    }

    const metadata = toSubredditMetadata(row.metadata);
    const subredditId = resolveSubredditAssetId({ metadata });
    if (!subredditId) {
      return {
        success: true,
        updated: false,
        message: "No-op: missing subreddit_id",
      };
    }

    const avatarFallbackUrl = buildSubredditUnavatarUrl(
      deps.socialProfileAssetsWorkflow.buildUnavatarUrl,
      metadata,
    );
    const mediaEntries = addSubredditAvatarFallback({
      media: toSubredditProfileMediaEntries(metadata.media),
      subredditId,
      avatarUrl: avatarFallbackUrl,
    });
    if (mediaEntries.length === 0) {
      return {
        success: true,
        updated: false,
        message: "No-op: missing subreddit media",
      };
    }

    const { media, updated } = yield* analyzeSubredditMedia({
      deps,
      contentEnrichment,
      media: mediaEntries,
      subredditId,
      entityId: row.id,
    });
    const buildOutput = (hasWork: boolean, includeEntity?: boolean) =>
      buildSubredditOutput({
        rowId: row.id,
        metadata: { ...metadata, media },
        updated: hasWork,
        message: hasWork ? undefined : "No-op: subreddit already enriched",
        includeEntity,
      });
    const store = databaseStep(async () =>
      deps.storage.pageInteractions.patchContentEntityMetadata({
        contentEntityId: row.id,
        patch: { media },
      }),
    );

    return {
      required: (updated ? store : Effect.void).pipe(
        Effect.map(() => buildOutput(updated, payload.waitForEnrichment)),
      ),
      background: () =>
        persistSubredditMedia({
          deps,
          media,
          subredditId,
          avatarFallbackUrl,
        }).pipe(
          Effect.map((hasNewImage) => buildOutput(updated || hasNewImage)),
        ),
    };
  });
}
