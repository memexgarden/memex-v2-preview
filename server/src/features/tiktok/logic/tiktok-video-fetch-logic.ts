import { Effect, Result } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  SocialPostMediaEntry,
  TiktokContentEntity,
  VideoMediaEntry,
} from "@app/common/features/page-interactions/types";
import { parseWebVttTranscript } from "../utils/parse-webvtt-transcript";
import { mapSharedContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import { normalizeLocalizedTranscriptMap } from "@app/common/features/core/utils/content/localized-metadata";
import { isTranscriptBodyRef } from "@app/common/features/content-bodies/types";
import type {
  TiktokVideoFetchDeps,
  GetTiktokVideoCoreDataOptions,
} from "../types";
import {
  extractPrimaryTiktokVideoEntry,
  normalizeTiktokMediaEntries,
} from "@app/common/features/core/utils/social-media/tiktok-media";
import { attempt, attemptSync } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { SaveInsufficientCreditsError } from "@app/common/features/entitlements/types";

type TiktokApiObject = Record<string, unknown>;

const asObject = (value: unknown): TiktokApiObject | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as TiktokApiObject)
    : null;

const asString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;

function getFirstUrlFromUrlList(value: unknown): string | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  for (const url of value) {
    const normalizedUrl = asString(url);
    if (normalizedUrl) {
      return normalizedUrl;
    }
  }

  return undefined;
}

function getVideoPlayAddressUrl(
  video: TiktokApiObject | null,
): string | undefined {
  return getFirstUrlFromUrlList(asObject(video?.PlayAddrStruct)?.UrlList);
}

function getMediumQualityVideoUrl(
  video: TiktokApiObject | null,
): string | undefined {
  const bitrateInfo = Array.isArray(video?.bitrateInfo)
    ? video.bitrateInfo
    : Array.isArray(video?.bitrateInfos)
      ? video.bitrateInfos
      : [];

  const variants = bitrateInfo
    .map((entry) => {
      const bitrateEntry = asObject(entry);
      const playAddr = asObject(bitrateEntry?.PlayAddr);
      const url = getFirstUrlFromUrlList(playAddr?.UrlList);
      const bitrate =
        typeof bitrateEntry?.Bitrate === "number"
          ? bitrateEntry.Bitrate
          : typeof bitrateEntry?.Bitrate === "string"
            ? Number(bitrateEntry.Bitrate)
            : Number.NaN;

      return {
        bitrate,
        url,
      };
    })
    .filter(
      (
        variant,
      ): variant is {
        bitrate: number;
        url: string;
      } => Number.isFinite(variant.bitrate) && !!variant.url,
    )
    .sort((a, b) => b.bitrate - a.bitrate);

  if (variants.length === 0) {
    return undefined;
  }

  return variants[Math.floor(variants.length / 2)]?.url;
}

function getTiktokVideoFileUrl(params: {
  video: TiktokApiObject | null;
  existingOriginalUrl?: string;
}): string {
  const candidateUrls = [
    getMediumQualityVideoUrl(params.video),
    getVideoPlayAddressUrl(params.video),
    asString(params.video?.playAddr),
    asString(params.video?.downloadAddr),
    params.existingOriginalUrl,
  ];

  for (const candidateUrl of candidateUrls) {
    if (!candidateUrl) {
      continue;
    }
    return candidateUrl;
  }

  throw new Error("TikTok API response missing playable video URL");
}

function getTiktokAudioUrl(params: {
  itemStruct: TiktokApiObject;
  existingPrimaryVideo?: VideoMediaEntry | null;
}): string | undefined {
  const music = asObject(params.itemStruct.music);
  return (
    asString(music?.playUrl) ??
    asString(music?.play_url) ??
    params.existingPrimaryVideo?.audio_url?.trim() ??
    params.existingPrimaryVideo?.audio_file?.original_url?.trim() ??
    undefined
  );
}

function normalizeTranscriptLanguage(language?: string): string {
  const normalized = language?.trim().toLowerCase() ?? "";
  if (!normalized) {
    return "en";
  }
  if (normalized === "english") {
    return "en";
  }
  return normalized;
}

function mapTranscript(
  transcription: Awaited<
    ReturnType<TiktokVideoFetchDeps["transcribeMediaUrl"]>
  >,
): VideoMediaEntry["transcript"] {
  const language = normalizeTranscriptLanguage(
    transcription.transcription_info?.language,
  );
  const segments =
    transcription.segments
      ?.map((segment) => ({
        text: segment.text,
        offset: segment.start,
        duration: Math.max(0, segment.end - segment.start),
      }))
      .filter((segment) => segment.text.trim().length > 0) ?? [];

  if (segments.length > 0) {
    return normalizeLocalizedTranscriptMap(
      { [language]: segments },
      { defaultLanguage: language },
    );
  }

  const text = transcription.text?.trim();
  if (!text) {
    return undefined;
  }

  return {
    [language]: [
      {
        text,
        offset: 0,
        duration: 0,
      },
    ],
  };
}

function hasTranscript(
  transcript: VideoMediaEntry["transcript"] | undefined,
): transcript is NonNullable<VideoMediaEntry["transcript"]> {
  return transcript != null && Object.keys(transcript).length > 0;
}

function mergeAuthor(params: {
  currentAuthor: Partial<TiktokContentEntity["author"]> | undefined;
  authorId: string;
  authorKey: string;
  authorUniqueId?: string;
  avatarSourceUrl?: string;
  author: TiktokApiObject | null;
}): TiktokContentEntity["author"] {
  const signature =
    asString(params.author?.signature) ?? params.currentAuthor?.signature;
  const avatarMedium =
    params.avatarSourceUrl ?? params.currentAuthor?.avatarMedium;
  const nickname =
    asString(params.author?.nickname) ?? params.currentAuthor?.nickname;
  const uniqueId = params.authorUniqueId ?? params.currentAuthor?.uniqueId;

  return {
    key: params.authorKey,
    id: params.authorId,
    ...(signature ? { signature } : {}),
    ...(avatarMedium ? { avatarMedium } : {}),
    ...(params.currentAuthor?.avatarImg
      ? { avatarImg: params.currentAuthor.avatarImg }
      : {}),
    ...(nickname ? { nickname } : {}),
    ...(uniqueId ? { uniqueId } : {}),
  };
}

function getTiktokMediaEntryKey(entry: SocialPostMediaEntry): string | null {
  if (entry.type === "image") {
    return entry.asset_id ?? entry.original_url ?? null;
  }

  return (
    entry.thumbnail?.asset_id ??
    entry.original_url ??
    entry.audio_url ??
    entry.audio_file?.original_url ??
    null
  );
}

type TiktokVideoFetchLogicDeps = TiktokVideoFetchDeps & { isEmulator: boolean };

export class TiktokVideoFetchLogic extends Logic<
  TiktokVideoFetchLogicDeps,
  Record<string, never>
> {
  constructor(deps: TiktokVideoFetchLogicDeps) {
    super({ deps, initialState: {} });
  }

  private fetchEnglishSubtitleTranscript(
    video: TiktokApiObject,
  ): Effect.Effect<VideoMediaEntry["transcript"], unknown> {
    const subtitleInfos = Array.isArray(video.subtitleInfos)
      ? video.subtitleInfos
      : [];
    const englishSubtitle = subtitleInfos
      .map((subtitle) => asObject(subtitle))
      .find((subtitle) => asString(subtitle?.LanguageCodeName) === "eng-US");
    const subtitleUrl =
      asString(englishSubtitle?.Url) ?? asString(englishSubtitle?.url);
    if (!subtitleUrl) return Effect.succeed(undefined);

    return attempt(async () => {
      const segments = parseWebVttTranscript(
        await this.deps.services.tiktok.fetchSubtitle(subtitleUrl),
      );
      return segments.length > 0 ? { en: segments } : undefined;
    });
  }

  private fetchTiktokTranscript(params: {
    video: TiktokApiObject;
    primaryVideo: Pick<
      VideoMediaEntry,
      "audio_url" | "audio_file" | "original_url"
    >;
    billingUserId?: string | null;
  }): Effect.Effect<VideoMediaEntry["transcript"], unknown> {
    const { billingUserId, primaryVideo, video } = params;
    const candidateUrls = [
      primaryVideo.audio_url?.trim(),
      primaryVideo.audio_file?.original_url?.trim(),
      primaryVideo.original_url?.trim(),
    ].filter((url): url is string => Boolean(url));

    return Effect.gen({ self: this }, function* () {
      const failures: unknown[] = [];
      for (const url of candidateUrls) {
        const result = yield* Effect.result(
          attempt(async () =>
            mapTranscript(
              await this.deps.transcribeMediaUrl({
                url,
                billing: billingUserId
                  ? {
                      userId: billingUserId,
                      action: "tiktok_video_transcription",
                    }
                  : null,
              }),
            ),
          ),
        );
        if (Result.isFailure(result)) {
          failures.push(result.failure);
          // Another URL for the same video would fail the same way.
          if (result.failure instanceof SaveInsufficientCreditsError) break;
        } else if (hasTranscript(result.success)) {
          return result.success;
        }
      }

      const subtitles = yield* Effect.result(
        this.fetchEnglishSubtitleTranscript(video),
      );
      if (Result.isSuccess(subtitles) && subtitles.success) {
        return subtitles.success;
      }

      const insufficientCredits = failures.find(
        (error) => error instanceof SaveInsufficientCreditsError,
      );
      if (insufficientCredits) return yield* Effect.fail(insufficientCredits);

      if (Result.isFailure(subtitles)) failures.push(subtitles.failure);
      if (failures.length === 0) return undefined;
      const errors = failures.map((error) =>
        error instanceof Error ? error : new Error(String(error)),
      );
      const messages = errors
        .map((error) => error.message.trim())
        .filter((message) => message.length > 0);
      return yield* Effect.fail(
        new Error(
          `Failed to fetch required TikTok transcript${
            messages.length > 0 ? `: ${messages.join("; ")}` : ""
          }`,
          {
            cause: errors.length === 1 ? errors[0] : new AggregateError(errors),
          },
        ),
      );
    });
  }

  /** The TikTok enrichment takes a Promise. */
  getTiktokVideoCoreData(
    videoId: string,
    options: GetTiktokVideoCoreDataOptions = {},
  ): Promise<TiktokContentEntity> {
    return runBoundaryEffect(this.readVideoCoreData(videoId, options));
  }

  private readVideoCoreData(
    videoId: string,
    options: GetTiktokVideoCoreDataOptions,
  ): Effect.Effect<TiktokContentEntity, unknown> {
    return Effect.gen({ self: this }, function* () {
      const payload = yield* attempt(async () =>
        this.deps.services.tiktok.fetchPostDetail(videoId),
      );
      const itemInfo = asObject(payload);
      const itemStruct = asObject(asObject(itemInfo?.itemInfo)?.itemStruct);
      if (!itemStruct) {
        return yield* Effect.fail(
          new Error("TikTok API response missing itemStruct"),
        );
      }

      const video = asObject(itemStruct.video);
      if (!video) {
        return yield* Effect.fail(
          new Error("TikTok API response missing video payload"),
        );
      }
      const author = asObject(itemStruct.author);
      const coverUrl = asString(video.originCover);
      if (!coverUrl) {
        return yield* Effect.fail(
          new Error("TikTok API response missing originCover"),
        );
      }

      const contentEntityId = yield* attempt(() =>
        mapSharedContentIdDeterministic({
          type: "tiktok",
          externalId: videoId,
        }),
      );

      const authorId =
        asString(author?.id) ?? asString(author?.uniqueId) ?? videoId;
      const authorUniqueId = asString(author?.uniqueId);
      const authorKey =
        asString(author?.key) ??
        authorUniqueId ??
        asString(author?.id) ??
        authorId;
      const avatarSourceUrl = asString(author?.avatarMedium);
      const shouldFetchTranscript = options.fetchTranscript ?? true;
      const existingMedia = normalizeTiktokMediaEntries(options.existingEntity);
      const existingPrimaryVideo = extractPrimaryTiktokVideoEntry(
        options.existingEntity,
      );
      const existingPrimaryVideoKey = existingPrimaryVideo
        ? getTiktokMediaEntryKey(existingPrimaryVideo)
        : null;
      const remainingMedia = existingMedia.filter((entry) => {
        const key = getTiktokMediaEntryKey(entry);
        return key == null || key !== existingPrimaryVideoKey;
      });
      const coverAssetId = coverUrl
        ? (existingPrimaryVideo?.thumbnail?.asset_id ?? contentEntityId)
        : undefined;
      const videoUrl = yield* attemptSync(() =>
        getTiktokVideoFileUrl({
          video,
          existingOriginalUrl: existingPrimaryVideo?.original_url,
        }),
      );
      const audioUrl = getTiktokAudioUrl({ itemStruct, existingPrimaryVideo });

      // A transcript already in object storage is kept by its reference.
      const existingTranscriptRef = isTranscriptBodyRef(
        existingPrimaryVideo?.transcript_ref,
      )
        ? existingPrimaryVideo?.transcript_ref
        : undefined;
      const savedTranscript = existingPrimaryVideo?.transcript;
      const transcript = hasTranscript(savedTranscript)
        ? savedTranscript
        : !existingTranscriptRef && shouldFetchTranscript
          ? yield* this.fetchTiktokTranscript({
              video,
              primaryVideo: {
                original_url: videoUrl,
                audio_url: audioUrl,
                audio_file: existingPrimaryVideo?.audio_file,
              },
              billingUserId: options.billingUserId,
            })
          : undefined;
      const media: TiktokContentEntity["media"] = [
        {
          type: "video",
          original_url: videoUrl,
          ...(audioUrl ? { audio_url: audioUrl } : {}),
          ...(coverAssetId || coverUrl
            ? {
                thumbnail: {
                  type: "image" as const,
                  ...(coverAssetId ? { asset_id: coverAssetId } : {}),
                  original_url: coverUrl,
                  ...(existingPrimaryVideo?.thumbnail?.description
                    ? {
                        description: existingPrimaryVideo.thumbnail.description,
                      }
                    : {}),
                },
              }
            : {}),
          ...(transcript ? { transcript } : {}),
          ...(!transcript && existingTranscriptRef
            ? { transcript_ref: existingTranscriptRef }
            : {}),
        },
        ...remainingMedia,
      ];

      return {
        id: contentEntityId,
        type: "tiktok",
        external_id: videoId,
        description:
          asString(itemStruct.desc) ??
          options.existingEntity?.description ??
          "",
        author: mergeAuthor({
          currentAuthor: options.existingEntity?.author,
          authorId,
          authorKey,
          authorUniqueId,
          avatarSourceUrl,
          author,
        }),
        media,
        created_at: options.existingEntity?.created_at ?? Date.now(),
        updated_at: Date.now(),
      };
    });
  }
}
