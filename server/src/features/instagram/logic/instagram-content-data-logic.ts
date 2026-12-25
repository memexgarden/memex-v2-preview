import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  ImageMediaEntry,
  InstagramContentEntity,
  InstagramProfileContentEntity,
  SocialPostMediaEntry,
} from "@app/common/features/page-interactions/types";
import {
  mapInstagramMediaAssetIdDeterministic,
  mapSharedContentIdDeterministic,
} from "@app/common/features/core/utils/content/content-id-policy";
import {
  getInstagramKindFromUrl,
  getInstagramPostShortcodeFromUrl,
  getInstagramProfileHandleFromUrl,
} from "@app/common/features/social-media/utils/instagram-url";
import { attempt, attemptSync } from "../../core/utils/attempt";
import type {
  InstagramContentDataLogicInterface,
  InstagramServiceInterface,
} from "../types";

type InstagramApiObject = Record<string, unknown>;

const asObject = (value: unknown): InstagramApiObject | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as InstagramApiObject)
    : null;

const asString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;

const asIdString = (value: unknown): string | undefined => {
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
};

const asNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

const asBoolean = (value: unknown): boolean | undefined =>
  typeof value === "boolean" ? value : undefined;

function getInstagramVideoDurationSeconds(
  entry: InstagramApiObject,
): number | undefined {
  const duration =
    asNumber(entry.duration) ??
    asNumber(entry.duration_seconds) ??
    asNumber(entry.durationSeconds);
  if (duration != null && duration >= 0) {
    return duration;
  }

  const durationMs =
    asNumber(entry.duration_ms) ??
    asNumber(entry.durationMillis) ??
    asNumber(entry.duration_millis);
  return durationMs != null && durationMs >= 0 ? durationMs / 1000 : undefined;
}

function normalizeRemoteAssetUrl(value: unknown): string | undefined {
  const url = asString(value);
  if (!url) {
    return undefined;
  }
  return url.startsWith("//") ? `https:${url}` : url;
}

function getOwner(payload: InstagramApiObject): InstagramApiObject | null {
  return asObject(payload.owner);
}

function getProfileResult(
  payload: InstagramApiObject,
): InstagramApiObject | null {
  return (
    asObject(payload.result) ??
    asObject(payload.data) ??
    asObject(payload.user) ??
    payload
  );
}

function getNestedCount(
  payload: InstagramApiObject,
  key: string,
): number | undefined {
  return asNumber(asObject(payload[key])?.count);
}

function normalizeHandle(value: unknown): string | undefined {
  return asString(value)?.replace(/^@+/, "").toLowerCase();
}

function extractBioLinks(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const links = value
    .map((link) => asString(link))
    .filter((link): link is string => !!link);
  return links.length > 0 ? [...new Set(links)] : undefined;
}

function resolveInstagramPostSourceUrl(params: {
  sourceUrl?: string;
  shortcode?: string;
  kind?: "post" | "reel";
}): string {
  if (params.sourceUrl?.trim()) {
    return params.sourceUrl.trim();
  }
  if (!params.shortcode?.trim()) {
    throw new Error("Instagram post URL or shortcode is required");
  }

  const path = params.kind === "reel" ? "reel" : "p";
  return `https://www.instagram.com/${path}/${params.shortcode.trim()}/`;
}

function resolveInstagramProfileSourceUrl(params: {
  sourceUrl?: string;
  handle?: string;
}): string {
  if (params.sourceUrl?.trim()) {
    return params.sourceUrl.trim();
  }
  if (!params.handle?.trim()) {
    throw new Error("Instagram profile URL or handle is required");
  }

  return `https://www.instagram.com/${params.handle.trim().replace(/^@+/, "")}/`;
}

async function mapInstagramMediaEntry(params: {
  shortcode: string;
  entry: InstagramApiObject;
  index: number;
}): Promise<SocialPostMediaEntry | null> {
  const sourceUrl = normalizeRemoteAssetUrl(params.entry.url);
  const thumbnailUrl = normalizeRemoteAssetUrl(params.entry.thumb);
  const isVideo = params.entry.is_video === true;
  const duration = getInstagramVideoDurationSeconds(params.entry);

  if (isVideo) {
    const thumbnailAssetId = thumbnailUrl
      ? await mapInstagramMediaAssetIdDeterministic({
          shortcode: params.shortcode,
          type: "video",
          index: params.index,
        })
      : undefined;
    if (!sourceUrl && !thumbnailUrl) {
      return null;
    }

    return {
      type: "video",
      ...(sourceUrl ? { original_url: sourceUrl } : {}),
      ...(duration != null ? { duration } : {}),
      ...(thumbnailUrl
        ? {
            thumbnail: {
              type: "image",
              asset_id: thumbnailAssetId,
              original_url: thumbnailUrl,
            } satisfies ImageMediaEntry,
          }
        : {}),
    };
  }

  if (!sourceUrl) {
    return null;
  }

  const assetId = await mapInstagramMediaAssetIdDeterministic({
    shortcode: params.shortcode,
    type: "image",
    index: params.index,
  });

  return {
    type: "image",
    asset_id: assetId,
    original_url: sourceUrl,
  };
}

async function mapInstagramMedia(params: {
  shortcode: string;
  media: unknown;
}): Promise<SocialPostMediaEntry[]> {
  if (!Array.isArray(params.media)) {
    return [];
  }

  const entries = await Promise.all(
    params.media.map((entry, index) => {
      const mediaEntry = asObject(entry);
      if (!mediaEntry) {
        return Promise.resolve(null);
      }
      return mapInstagramMediaEntry({
        shortcode: params.shortcode,
        entry: mediaEntry,
        index,
      });
    }),
  );

  return entries.filter(
    (entry): entry is SocialPostMediaEntry => entry != null,
  );
}

type InstagramPostRequest = Parameters<
  InstagramContentDataLogicInterface["getInstagramPostData"]
>[0];
type InstagramProfileRequest = Parameters<
  InstagramContentDataLogicInterface["getInstagramProfileData"]
>[0];

function resolveInstagramPost(params: InstagramPostRequest): {
  sourceUrl: string;
  shortcode: string;
} {
  const sourceUrl = resolveInstagramPostSourceUrl(params);
  const shortcode =
    getInstagramPostShortcodeFromUrl(sourceUrl) ??
    params.shortcode?.trim() ??
    params.existingEntity?.shortcode?.trim();
  if (!shortcode) {
    throw new Error("Instagram post shortcode is required");
  }
  return { sourceUrl, shortcode };
}

function resolveInstagramProfile(params: InstagramProfileRequest): {
  sourceUrl: string;
  requestedHandle: string;
} {
  const sourceUrl = resolveInstagramProfileSourceUrl(params);
  const requestedHandle =
    getInstagramProfileHandleFromUrl(sourceUrl) ??
    normalizeHandle(params.handle) ??
    normalizeHandle(params.existingEntity?.author_handle);
  if (!requestedHandle) {
    throw new Error("Instagram profile handle is required");
  }
  return { sourceUrl, requestedHandle };
}

type InstagramContentDataLogicDeps = {
  services: { instagram: InstagramServiceInterface };
  getAvatarAssetPath: (handle: string) => string;
};

export class InstagramContentDataLogic
  extends Logic<InstagramContentDataLogicDeps, Record<string, never>>
  implements InstagramContentDataLogicInterface
{
  constructor(deps: InstagramContentDataLogicDeps) {
    super({ deps, initialState: {} });
  }

  getInstagramPostData(
    params: InstagramPostRequest,
  ): Effect.Effect<InstagramContentEntity, unknown> {
    return Effect.gen({ self: this }, function* () {
      const post = yield* attemptSync(() => resolveInstagramPost(params));
      const answer = yield* this.deps.services.instagram.fetchContent(
        post.sourceUrl,
      );
      return yield* this.toInstagramPost({ ...params, ...post, answer });
    });
  }

  private toInstagramPost(
    params: InstagramPostRequest &
      ReturnType<typeof resolveInstagramPost> & { answer: unknown },
  ): Effect.Effect<InstagramContentEntity, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { sourceUrl, shortcode } = params;
      const payload = asObject(params.answer);
      if (!payload) {
        return yield* Effect.fail(
          new Error("Instagram API response missing payload"),
        );
      }

      const owner = getOwner(payload);
      const authorHandle =
        normalizeHandle(owner?.username) ??
        params.existingEntity?.author_handle?.trim();
      if (!authorHandle) {
        return yield* Effect.fail(
          new Error("Instagram API response missing owner.username"),
        );
      }

      const media = yield* attempt(() =>
        mapInstagramMedia({
          shortcode,
          media: payload.media,
        }),
      );
      const caption = Array.isArray(payload.media)
        ? (payload.media
            .map((entry) => asString(asObject(entry)?.caption))
            .find((value): value is string => !!value) ?? "")
        : "";
      const externalId = shortcode;
      const id = yield* attempt(() =>
        mapSharedContentIdDeterministic({
          type: "instagram",
          externalId,
        }),
      );
      const now = Date.now();

      return {
        ...(params.existingEntity ?? {}),
        id,
        type: "instagram",
        external_id: externalId,
        shortcode,
        url: sourceUrl,
        caption: caption || params.existingEntity?.caption || "",
        author_name:
          asString(owner?.full_name) ??
          params.existingEntity?.author_name ??
          authorHandle,
        author_handle: authorHandle,
        ...(asIdString(owner?.id) ? { author_id: asIdString(owner?.id) } : {}),
        ...(normalizeRemoteAssetUrl(owner?.profile_picture)
          ? {
              author_profile_picture_url: normalizeRemoteAssetUrl(
                owner?.profile_picture,
              ),
            }
          : {}),
        instagram_kind:
          getInstagramKindFromUrl(sourceUrl) ??
          params.kind ??
          params.existingEntity?.instagram_kind ??
          "post",
        media: media.length > 0 ? media : (params.existingEntity?.media ?? []),
        created_at: params.existingEntity?.created_at ?? now,
        updated_at: now,
      };
    });
  }

  getInstagramProfileData(
    params: InstagramProfileRequest,
  ): Effect.Effect<InstagramProfileContentEntity, unknown> {
    return Effect.gen({ self: this }, function* () {
      const profile = yield* attemptSync(() => resolveInstagramProfile(params));
      const answer = yield* this.deps.services.instagram.fetchProfile(
        profile.requestedHandle,
      );
      return yield* this.toInstagramProfile({ ...params, ...profile, answer });
    });
  }

  private toInstagramProfile(
    params: InstagramProfileRequest &
      ReturnType<typeof resolveInstagramProfile> & { answer: unknown },
  ): Effect.Effect<InstagramProfileContentEntity, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { sourceUrl, requestedHandle } = params;
      const payload = asObject(params.answer);
      if (!payload) {
        return yield* Effect.fail(
          new Error("Instagram API response missing payload"),
        );
      }

      const owner = getProfileResult(payload);
      if (!owner) {
        return yield* Effect.fail(
          new Error("Instagram profile API response missing result"),
        );
      }
      const authorHandle =
        normalizeHandle(owner?.username) ??
        params.existingEntity?.author_handle ??
        requestedHandle;
      const avatarUrl =
        normalizeRemoteAssetUrl(owner?.profile_pic_url_hd) ??
        normalizeRemoteAssetUrl(owner?.profile_pic_url) ??
        params.existingEntity?.media?.find((entry) => entry.type === "avatar")
          ?.original_url;
      const avatarAssetPath = this.deps.getAvatarAssetPath(authorHandle);
      const id = yield* attempt(() =>
        mapSharedContentIdDeterministic({
          type: "instagramProfile",
          externalId: authorHandle,
        }),
      );
      const now = Date.now();

      return {
        ...(params.existingEntity ?? {}),
        id,
        type: "instagramProfile",
        external_id: authorHandle,
        author_handle: authorHandle,
        url: sourceUrl,
        author_id:
          asIdString(owner?.id) ??
          params.existingEntity?.author_id ??
          undefined,
        author_name:
          asString(owner?.full_name) ??
          params.existingEntity?.author_name ??
          authorHandle,
        description:
          asString(owner?.biography) ??
          params.existingEntity?.description ??
          undefined,
        follower_count:
          getNestedCount(owner, "edge_followed_by") ??
          asNumber(owner?.follower_count) ??
          params.existingEntity?.follower_count,
        following_count:
          getNestedCount(owner, "edge_follow") ??
          asNumber(owner?.following_count) ??
          params.existingEntity?.following_count,
        is_private:
          asBoolean(owner?.is_private) ?? params.existingEntity?.is_private,
        is_verified:
          asBoolean(owner?.is_verified) ?? params.existingEntity?.is_verified,
        bio_links:
          extractBioLinks(owner?.bio_links) ?? params.existingEntity?.bio_links,
        media: avatarUrl
          ? [
              {
                type: "avatar",
                asset_id: avatarAssetPath,
                original_url: avatarUrl,
              },
            ]
          : params.existingEntity?.media,
        created_at: params.existingEntity?.created_at ?? now,
        updated_at: now,
      };
    });
  }
}
