import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import type {
  AvatarMediaEntry,
  InstagramContentEntity,
  InstagramProfileContentEntity,
} from "@app/common/features/page-interactions/types";
import type {
  SaveContentInput,
  SaveContentOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type {
  FunctionHandlerDeps,
  SocialSaveWorkflow,
} from "../../core/handlers/types";
import { attempt, databaseStep } from "../../core/utils/attempt";
import { type EnrichmentPlan } from "../../core/utils/deferred-enrichment";
import { reportAsyncEnrichmentIssue } from "../../core/utils/async-enrichment-error-reporting";
import { CLIENT_ACTION_MIN_START_USAGE_MICROS } from "@app/common/features/usage-pricing/types";
import type {
  InstagramAnalyzableMedia,
  InstagramMediaPersistenceInput,
  EnrichInstagramContentInput,
} from "../types";
import {
  buildInstagramOutput,
  buildInstagramProfileSaveInput,
  resolveLegacyInstagramPost,
  toInstagramMetadata,
  toInstagramProfileMetadata,
} from "../utils/instagram-enrichment-metadata";
import type { InstagramContentRow } from "../storage/types";

type SaveContent = (input: SaveContentInput) => Promise<SaveContentOutput>;

type InstagramEnrichmentLogicDeps = {
  storage: Pick<
    FunctionHandlerDeps["storage"],
    "instagram" | "pageInteractions"
  >;
  services: Pick<
    FunctionHandlerDeps["services"],
    "openRouter" | "backendSentry"
  >;
  getAvatarAssetPath: (handle: string) => string;
  getInstagramPostData: SocialSaveWorkflow["getInstagramPostData"];
  getInstagramProfileData: SocialSaveWorkflow["getInstagramProfileData"];
  persistInstagramImages: (
    params: InstagramMediaPersistenceInput,
  ) => Effect.Effect<string[]>;
  analyzeRemoteImage: (
    sourceUrl: string,
  ) => Effect.Effect<string | undefined, unknown>;
  hasUsageBalanceToStartStep: (
    userId: string,
    requiredUsageMicros: number,
  ) => Promise<boolean>;
  insufficientCreditsMessage: string;
  resolveBillingUserId: (params: {
    userId: string | null;
    rowUserId?: string | null;
  }) => Promise<string | null>;
  hasMissingVideoMediaSummaries: (
    media: InstagramContentEntity["media"],
  ) => boolean;
  enrichVideoMediaSummaries: (params: {
    signal: AbortSignal;
    userId: string | null;
    media: InstagramContentEntity["media"];
    onError: (
      error: unknown,
      context: { mediaIndex: number; language: string },
    ) => Promise<void>;
  }) => Promise<{
    updated: boolean;
    media: InstagramContentEntity["media"];
  }>;
  recordSummaryAiConnectionUnavailable: (params: {
    requestId?: string;
    contentEntityId: string;
    error: unknown;
  }) => Promise<void>;
};

export class InstagramEnrichmentLogic extends Logic<
  InstagramEnrichmentLogicDeps,
  Record<string, never>
> {
  constructor(deps: InstagramEnrichmentLogicDeps) {
    super({ deps, initialState: {} });
  }

  private analyzeImages(params: {
    callerId: string | null;
    entityId: string;
    contentType: "instagram" | "instagramProfile";
    media: InstagramAnalyzableMedia[];
    userId?: string | null;
  }): Effect.Effect<{
    media: InstagramAnalyzableMedia[];
    updated: boolean;
    errors: string[];
  }> {
    const { analyzeRemoteImage, services } = this.deps;
    return Effect.gen(function* () {
      if (!services.openRouter) {
        return { media: params.media, updated: false, errors: [] };
      }

      let updated = false;
      const errors: string[] = [];
      const describe = (image: {
        asset_id?: string;
        original_url?: string;
        description?: string;
      }): Effect.Effect<string | undefined> => {
        const sourceUrl = image.original_url;
        if (!sourceUrl?.trim() || image.description?.trim()) {
          return Effect.succeed(undefined);
        }
        return analyzeRemoteImage(sourceUrl).pipe(
          Effect.map((description) => {
            if (description) updated = true;
            return description || undefined;
          }),
          // One image that fails does not lose the paid result of another.
          Effect.catch((error) =>
            Effect.sync(() => {
              errors.push(
                `Failed to analyze Instagram image ${image.asset_id ?? sourceUrl}: ${
                  error instanceof Error ? error.message : String(error)
                }`,
              );
              reportAsyncEnrichmentIssue({
                backendSentry: services.backendSentry,
                error,
                contentType: params.contentType,
                stage: "analyze-image",
                entityId: params.entityId,
                userId: params.userId ?? params.callerId,
                extras: { assetId: image.asset_id },
              });
              return undefined;
            }),
          ),
        );
      };

      const media = yield* Effect.forEach(
        params.media,
        (entry): Effect.Effect<InstagramAnalyzableMedia> => {
          if (entry.type === "video") {
            const { thumbnail } = entry;
            if (!thumbnail) return Effect.succeed(entry);
            return Effect.map(describe(thumbnail), (description) =>
              description
                ? { ...entry, thumbnail: { ...thumbnail, description } }
                : entry,
            );
          }
          if (entry.type !== "image" && entry.type !== "avatar") {
            return Effect.succeed(entry);
          }
          return Effect.map(describe(entry), (description) =>
            description ? { ...entry, description } : entry,
          );
        },
        { concurrency: "unbounded" },
      );
      return { media, updated, errors };
    });
  }

  /** A post without its saved author is still complete. */
  private ensureInstagramProfileSaved(params: {
    saveContent: SaveContent;
    metadata: Partial<InstagramContentEntity>;
    entityId: string;
    userId: string | null;
  }): Effect.Effect<string | undefined> {
    const { metadata } = params;
    const authorHandle = metadata.author_handle?.trim();
    if (!authorHandle) return Effect.succeed(undefined);
    return attempt(async () =>
      params.saveContent(
        buildInstagramProfileSaveInput({
          metadata,
          authorHandle,
          avatarAssetPath: this.deps.getAvatarAssetPath(authorHandle),
        }),
      ),
    ).pipe(
      Effect.uninterruptible,
      Effect.map(({ entity }) => (entity as { id?: string }).id),
      Effect.catch((error) =>
        Effect.sync(() => {
          reportAsyncEnrichmentIssue({
            backendSentry: this.deps.services.backendSentry,
            error,
            contentType: "instagram",
            stage: "save-instagram-profile",
            entityId: params.entityId,
            userId: params.userId,
            extras: { authorHandle: metadata.author_handle },
          });
          return undefined;
        }),
      ),
    );
  }

  private storeMetadata(
    contentEntityId: string,
    patch: Partial<InstagramContentEntity | InstagramProfileContentEntity>,
  ): Effect.Effect<void, unknown> {
    return databaseStep(async () =>
      this.deps.storage.pageInteractions.patchContentEntityMetadata({
        contentEntityId,
        patch,
      }),
    ).pipe(Effect.asVoid);
  }

  private readPost(
    row: InstagramContentRow,
    payload: EnrichInstagramContentInput,
    metadata: Partial<InstagramContentEntity>,
  ): Effect.Effect<InstagramContentEntity, unknown> {
    const legacyPost = resolveLegacyInstagramPost({
      externalId: row.external_id,
    });
    const externalId = row.external_id?.trim() ?? "";
    const needsCoreData =
      payload.reason === "instagram-backfill-force-refresh" ||
      !metadata.caption?.trim() ||
      !metadata.author_handle?.trim() ||
      !Array.isArray(metadata.media) ||
      metadata.media.length === 0;
    if (!needsCoreData) {
      return Effect.succeed({
        ...metadata,
        id: row.id,
        type: "instagram",
        external_id: row.external_id ?? metadata.external_id ?? "",
        media: metadata.media ?? [],
      } as InstagramContentEntity);
    }
    const shortcode =
      legacyPost?.shortcode ??
      (/^[A-Za-z0-9_-]+$/.test(externalId)
        ? externalId
        : metadata.shortcode?.trim());
    if (!shortcode) {
      return Effect.fail(
        new Error(`Unable to resolve Instagram post URL for entity ${row.id}`),
      );
    }
    return attempt(() =>
      this.deps.getInstagramPostData({
        shortcode,
        kind: legacyPost?.kind ?? metadata.instagram_kind ?? undefined,
        sourceUrl: metadata.url ?? legacyPost?.sourceUrl,
        existingEntity: metadata,
      }),
    );
  }

  private enrichInstagramPost(
    row: InstagramContentRow,
    payload: EnrichInstagramContentInput,
    request: { userId: string | null; saveContent: SaveContent },
  ): Effect.Effect<EnrichContentOutput | EnrichmentPlan, unknown> {
    return Effect.gen({ self: this }, function* () {
      const metadata = toInstagramMetadata(row.metadata);
      const post = yield* this.readPost(row, payload, metadata);
      const postMedia = post.media ?? [];
      const billingUserId =
        payload.skipBilling !== true && postMedia.length > 0
          ? yield* attempt(() =>
              this.deps.resolveBillingUserId({
                userId: request.userId,
                rowUserId: row.user_id,
              }),
            )
          : null;
      if (
        billingUserId &&
        !(yield* attempt(() =>
          this.deps.hasUsageBalanceToStartStep(
            billingUserId,
            CLIENT_ACTION_MIN_START_USAGE_MICROS,
          ),
        ))
      ) {
        return buildInstagramOutput({
          rowId: row.id,
          type: "instagram",
          metadata: { ...metadata, ...post, media: postMedia },
          updated: false,
          success: true,
          message: this.deps.insufficientCreditsMessage,
          includeEntity: payload.waitForEnrichment,
        });
      }

      const userId = billingUserId ?? request.userId;
      const analysis = yield* this.analyzeImages({
        callerId: request.userId,
        entityId: row.id,
        contentType: "instagram",
        media: postMedia,
        userId: billingUserId ?? row.user_id,
      });
      const media = postMedia.map((entry, index) => {
        const analyzed = analysis.media[index];
        if (!analyzed) return entry;
        return entry.type === "video" && analyzed.type === "video"
          ? { ...entry, thumbnail: analyzed.thumbnail ?? entry.thumbnail }
          : (analyzed as InstagramContentEntity["media"][number]);
      });
      const profileContentId = yield* this.ensureInstagramProfileSaved({
        saveContent: request.saveContent,
        metadata: post,
        entityId: row.id,
        userId,
      });
      const nextMetadata: Partial<InstagramContentEntity> = {
        ...metadata,
        ...post,
        id: row.id,
        ...(profileContentId ? { profile_content_id: profileContentId } : {}),
        media,
      };

      const required = Effect.gen({ self: this }, function* () {
        // Stores the paid descriptions before the asset uploads.
        yield* this.storeMetadata(row.id, nextMetadata);
        const errors = [
          ...analysis.errors,
          ...(yield* this.deps.persistInstagramImages({
            callerId: request.userId,
            media,
            contentType: "instagram",
            entityId: row.id,
          })),
        ];
        return buildInstagramOutput({
          rowId: row.id,
          type: "instagram",
          metadata: nextMetadata,
          updated:
            JSON.stringify(metadata) !== JSON.stringify(nextMetadata) ||
            analysis.updated ||
            this.deps.hasMissingVideoMediaSummaries(media),
          ...describeErrors(errors, "instagram-media-enrichment"),
          includeEntity: payload.waitForEnrichment,
        });
      });

      return {
        required,
        background: (output) =>
          Effect.gen({ self: this }, function* () {
            const summaries = yield* this.summarizeVideos({
              entityId: row.id,
              media,
              userId,
              processingRequestId: payload.processingRequestId,
            });
            if (!summaries.updated) return output;
            yield* this.storeMetadata(row.id, { media: summaries.media });
            return buildInstagramOutput({
              rowId: row.id,
              type: "instagram",
              metadata: { ...nextMetadata, media: summaries.media },
              updated: true,
              includeEntity: payload.waitForEnrichment,
            });
          }),
      };
    });
  }

  private summarizeVideos(params: {
    entityId: string;
    media: InstagramContentEntity["media"];
    userId: string | null;
    processingRequestId?: string;
  }) {
    const { entityId, media, userId } = params;
    return attempt((signal) =>
      this.deps.enrichVideoMediaSummaries({
        signal,
        userId,
        media,
        onError: async (error, context) => {
          reportAsyncEnrichmentIssue({
            backendSentry: this.deps.services.backendSentry,
            error,
            contentType: "instagram",
            stage: "generate-video-summary",
            entityId,
            userId,
            extras: {
              mediaIndex: context.mediaIndex,
              language: context.language,
            },
          });
          await this.deps.recordSummaryAiConnectionUnavailable({
            requestId: params.processingRequestId,
            contentEntityId: entityId,
            error,
          });
        },
      }),
    );
  }

  private enrichInstagramProfile(
    row: InstagramContentRow,
    payload: EnrichInstagramContentInput,
    userId: string | null,
  ): Effect.Effect<EnrichContentOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const metadata = toInstagramProfileMetadata(row.metadata);
      const handle = row.external_id;
      const needsCoreData =
        !metadata.author_name?.trim() ||
        !metadata.description?.trim() ||
        !Array.isArray(metadata.media) ||
        metadata.media.length === 0;
      const profile =
        handle && needsCoreData
          ? yield* attempt(() =>
              this.deps.getInstagramProfileData({
                handle,
                existingEntity: metadata,
              }),
            )
          : ({
              ...metadata,
              id: row.id,
              type: "instagramProfile",
              external_id: row.external_id ?? metadata.external_id ?? "",
            } as InstagramProfileContentEntity);
      const analysis = yield* this.analyzeImages({
        callerId: userId,
        entityId: row.id,
        contentType: "instagramProfile",
        media: profile.media ?? [],
        userId: row.user_id,
      });
      const media = analysis.media as AvatarMediaEntry[];
      const nextMetadata: Partial<InstagramProfileContentEntity> = {
        ...metadata,
        ...profile,
        media,
      };
      // Stores the paid descriptions before the asset uploads.
      yield* this.storeMetadata(row.id, nextMetadata);
      const errors = [
        ...analysis.errors,
        ...(yield* this.deps.persistInstagramImages({
          callerId: userId,
          media,
          contentType: "instagramProfile",
          entityId: row.id,
        })),
      ];

      return buildInstagramOutput({
        rowId: row.id,
        type: "instagramProfile",
        metadata: nextMetadata,
        updated: JSON.stringify(metadata) !== JSON.stringify(nextMetadata),
        ...describeErrors(errors, "instagram-profile-enrichment"),
        includeEntity: payload.waitForEnrichment,
      });
    });
  }

  enrichInstagramContent(
    payload: EnrichInstagramContentInput,
    request: { userId: string | null; saveContent: SaveContent },
  ): Effect.Effect<EnrichContentOutput | EnrichmentPlan, unknown> {
    return Effect.gen({ self: this }, function* () {
      const entityId = payload.entity_id?.trim();
      if (!entityId) {
        return {
          success: true,
          updated: false,
          message: "No-op: missing entity_id",
        };
      }

      const row = yield* attempt(async () =>
        this.deps.storage.instagram.getContentEntity(entityId),
      );
      if (row?.type === "instagramProfile") {
        return yield* this.enrichInstagramProfile(row, payload, request.userId);
      }
      if (row?.type === "instagram") {
        return yield* this.enrichInstagramPost(row, payload, request);
      }
      return {
        success: true,
        updated: false,
        message: "No-op: Instagram entity not found",
      };
    });
  }
}

function describeErrors(errors: string[], stage: string) {
  const message = errors.length > 0 ? errors.join("; ") : undefined;
  return {
    message,
    recoverableError: message ? { stage, message } : undefined,
  };
}
