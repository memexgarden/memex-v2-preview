import { ExtUIContextType } from "@/features/core/live/ui/types";
import {
  SocialPostMediaEntry,
  TweetMediaEntry,
  VideoMediaEntry,
} from "@app/common/features/page-interactions/types";
import { Badge } from "@/features/core/ui/coss/badge";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { formatSecondsToHHMMSS } from "@app/common/features/core/utils/format-time";
import { getVideoMediaDurationSeconds } from "../../content-types/video-duration";
import { CachedImage } from "@/features/image-support/ui/cached-image";
import { VideoPlayIndicator } from "../../content-types/video-thumbnail-preview";
import { trimNonEmptyString } from "./top-level-helpers";

type ImageCandidate = {
  primary?: string;
  fallback?: string;
};
export type SocialMediaPreviewItem = {
  key: string;
  preview: ImageCandidate;
  isVideo: boolean;
  mediaIndex: number;
  durationLabel?: string;
};
const buildImageCandidate = (params: {
  originalUrl?: string;
  assetId?: string;
  getAssetUrl: (assetId: string) => string;
  preferStoredAsset?: boolean;
}): ImageCandidate | null => {
  const originalUrl = trimNonEmptyString(params.originalUrl);
  const assetId = trimNonEmptyString(params.assetId);
  const storedAssetUrl = assetId ? params.getAssetUrl(assetId) : undefined;
  const primary = params.preferStoredAsset ? storedAssetUrl : originalUrl;
  const fallback = params.preferStoredAsset ? originalUrl : storedAssetUrl;
  if (!primary && !fallback) {
    return null;
  }
  return {
    primary,
    fallback,
  };
};
const getImageCandidateSource = (
  candidate: ImageCandidate | null | undefined,
): string | undefined => candidate?.primary ?? candidate?.fallback;
const getImageCandidateKey = (
  candidate: ImageCandidate,
  fallbackKey: string,
): string => candidate.primary ?? candidate.fallback ?? fallbackKey;
export const buildSocialMediaPreviewItems = (params: {
  mediaEntries: Array<SocialPostMediaEntry | TweetMediaEntry>;
  getAssetUrl: (assetId: string) => string;
  preferStoredAssets?: boolean;
}): SocialMediaPreviewItem[] =>
  params.mediaEntries.flatMap((entry, index) => {
    if (entry.type === "youtube") {
      return [];
    }
    const preview =
      entry.type === "video"
        ? buildImageCandidate({
            originalUrl: entry.thumbnail?.original_url,
            assetId: entry.thumbnail?.asset_id,
            getAssetUrl: params.getAssetUrl,
            preferStoredAsset: params.preferStoredAssets,
          })
        : buildImageCandidate({
            originalUrl: entry.original_url,
            assetId: entry.asset_id,
            getAssetUrl: params.getAssetUrl,
            preferStoredAsset: params.preferStoredAssets,
          });
    if (preview == null) {
      return [];
    }
    return [
      {
        key: `${entry.type}-${index}-${getImageCandidateKey(preview, `preview-${index}`)}`,
        preview,
        isVideo: entry.type === "video",
        mediaIndex: index,
        durationLabel:
          entry.type === "video" ? formatVideoDuration(entry) : undefined,
      },
    ];
  });
const formatVideoDuration = (video: VideoMediaEntry): string | undefined => {
  const durationInSeconds = getVideoMediaDurationSeconds(video);
  return durationInSeconds != null
    ? formatSecondsToHHMMSS(durationInSeconds)
    : undefined;
};
export const SocialMediaPreviewGrid = ({
  items,
  alt,
  matchedMediaIndices,
  shouldResolve,
  bgModules,
}: {
  items: SocialMediaPreviewItem[];
  alt?: string;
  matchedMediaIndices?: Set<number>;
  shouldResolve?: boolean;
  bgModules?: ExtUIContextType["bgModules"];
}) => {
  const visibleItems = items.slice(0, 4);
  const overflowCount = Math.max(items.length - visibleItems.length, 0);
  if (visibleItems.length === 0) {
    return null;
  }
  if (visibleItems.length === 1) {
    const [item] = visibleItems;
    const src = getImageCandidateSource(item.preview);
    if (!src) {
      return null;
    }
    return (
      <div
        data-media-match={
          matchedMediaIndices?.has(item.mediaIndex) ? "true" : undefined
        }
        data-testid="social-media-preview-grid"
        data-video-preview={item.isVideo ? "true" : undefined}
        className="f3-ThumbnailContainer relative aspect-video w-full overflow-hidden bg-card"
      >
        <CachedImage
          src={src}
          fallbackSrc={item.preview.primary ? item.preview.fallback : undefined}
          alt={alt}
          component="img"
          shouldResolve={shouldResolve}
          bgModules={bgModules}
          className="block size-full object-cover object-center"
        />
        {item.durationLabel ? (
          <Badge
            variant="secondary"
            className="pointer-events-none absolute top-2 left-2"
          >
            {item.durationLabel}
          </Badge>
        ) : null}
        {item.isVideo && <VideoPlayIndicator />}
      </div>
    );
  }
  return (
    <div
      data-testid="social-media-preview-grid"
      data-preview-count={items.length}
      className={cn(
        "f3-SocialMediaPreviewGridContainer grid gap-1 overflow-hidden w-full min-h-0 aspect-video",
        visibleItems.length === 1 ? "grid-cols-1" : "grid-cols-2",
      )}
    >
      {visibleItems.map((item, index) => {
        const src = getImageCandidateSource(item.preview);
        const shouldShowOverflow = overflowCount > 0 && index === 3;
        if (!src) {
          return null;
        }
        return (
          <div
            key={item.key}
            data-media-match={
              matchedMediaIndices?.has(item.mediaIndex) ? "true" : undefined
            }
            data-testid="social-media-preview-tile"
            data-video-preview={item.isVideo ? "true" : undefined}
            className={cn("relative min-w-0 min-h-0 overflow-hidden bg-card")}
          >
            <CachedImage
              src={src}
              fallbackSrc={
                item.preview.primary ? item.preview.fallback : undefined
              }
              component="img"
              shouldResolve={shouldResolve}
              bgModules={bgModules}
              className="w-full h-full object-cover min-w-0 min-h-0 block"
            />
            {item.durationLabel ? (
              <span
                className={cn(
                  "absolute top-2 left-2 z-1 py-0.5 px-1.5 text-foreground text-xs pointer-events-none",
                )}
              >
                {item.durationLabel}
              </span>
            ) : null}
            {item.isVideo && !shouldShowOverflow && <VideoPlayIndicator />}
            {shouldShowOverflow && (
              <div
                data-testid="social-media-overflow-indicator"
                className={cn(
                  "absolute inset-0 flex items-center justify-center",
                )}
              >
                {
                  <span className="min-w-auto box-content inline">
                    {"+"}
                    {overflowCount}
                  </span>
                }
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
