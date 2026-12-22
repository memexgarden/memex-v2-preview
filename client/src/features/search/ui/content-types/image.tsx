import type { BrowserFileServiceInterface } from "@/features/ui-environment/services/types";
import type {
  ContentTypeRenderParams,
  ContentTypeRenderSpec,
} from "./render-spec";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { UnavailableImageRetryOptions } from "@/features/core/live/ui/ui-capabilities";
import type { CSSProperties, ElementType, ReactNode } from "react";
import { Skeleton } from "@/features/core/ui/coss/skeleton";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Spinner } from "@/features/core/ui/coss/spinner";
import type { ImageContentEntity } from "@app/common/features/page-interactions/types";
import { isDirectUiSafeImageUrl } from "@/features/image-support/utils/direct-ui-safe-image-url";
import { useResolvedImageCandidateWithBgModules } from "@/features/core/live/ui/ui-capabilities";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { getPublicImageUrl } from "@app/common/features/image-support/utils/image-url";
import { IMAGE_NATIVE_FULLSCREEN_TARGET_ATTRIBUTE } from "../result-cards/constants";
import { useLogic } from "@/features/core/logic/use-logic";
import {
  ImageWithLoadingLogic,
  type SearchImageCandidate,
} from "./image-with-loading-logic";
export type ImageWithLoadingProps = {
  src: string;
  fallbackSrc?: string;
  fallbackSrcs?: string[];
  retryUnavailable?: UnavailableImageRetryOptions;
  retryUnavailableFallbackSrcs?: string[];
  fallbackContent?: ReactNode;
  frameHeight?: string;
  $contentId: string;
  $isMatched?: boolean;
  shouldResolve?: boolean;
  nativeFullscreenTarget?: boolean;
  containerComponent?: ElementType;
  containerClassName?: string;
  imageClassName?: string;
  imageComponent?: ElementType;
  alt?: string;
  bgModules?: ExtUIContextType["bgModules"];
  browserFileService?: BrowserFileServiceInterface;
};
export const ImageWithLoading = (props: ImageWithLoadingProps) => {
  if (props.bgModules != null) {
    return (
      <ImageWithLoadingWithBgModules {...props} bgModules={props.bgModules} />
    );
  }
  return <ImageWithLoadingWithHook {...props} />;
};
const ImageWithLoadingWithHook = (props: ImageWithLoadingProps) => {
  const { bgModules, services } = useUIContext();
  return (
    <ImageWithLoadingWithBgModules
      {...props}
      bgModules={bgModules}
      browserFileService={services.browserFile}
    />
  );
};
const ImageWithLoadingWithBgModules = ({
  src,
  fallbackSrc,
  fallbackSrcs,
  retryUnavailable,
  retryUnavailableFallbackSrcs,
  fallbackContent,
  frameHeight,
  $contentId,
  $isMatched = false,
  shouldResolve = true,
  nativeFullscreenTarget = false,
  containerComponent: Container = "div",
  containerClassName,
  imageClassName,
  imageComponent: Image = "img",
  alt,
  bgModules,
  browserFileService,
}: ImageWithLoadingProps & {
  bgModules: ExtUIContextType["bgModules"];
}) => {
  const candidateSources: SearchImageCandidate[] = [
    src,
    fallbackSrc,
    ...(fallbackSrcs ?? []),
  ]
    .filter(
      (value): value is string =>
        !!value && (shouldResolve || isDirectUiSafeImageUrl(value)),
    )
    .map((value, index) => ({
      src: value,
      shouldRetryUnavailable:
        index === 0
          ? retryUnavailable != null && retryUnavailableFallbackSrcs == null
          : retryUnavailableFallbackSrcs?.includes(value) === true,
    }));
  const candidateSourcesKey = candidateSources
    .map((candidate) => candidate.src)
    .join("|");
  const { logic, state } = useLogic({
    LogicClass: ImageWithLoadingLogic,
    deps: {},
    inputs: {
      browserFileService,
      candidateSources,
      candidateSourcesKey,
    },
  });
  const candidateIndex = state.candidateIndex;
  const activeCandidate = candidateSources[candidateIndex];
  const activeSrc = activeCandidate?.src;
  useResolvedImageCandidateWithBgModules(activeSrc, bgModules, {
    retryUnavailable: activeCandidate?.shouldRetryUnavailable
      ? retryUnavailable
      : undefined,
    profile: "thumbnail",
    onChange: logic.handleResolvedSourceChange,
  });
  return (
    <Container
      className={cn(
        "f3-ThumbnailContainer overflow-hidden relative bg-background",
        frameHeight && "flex items-center justify-center",
        containerClassName,
      )}
      style={{
        height: frameHeight,
      }}
      data-media-match={$isMatched ? "true" : undefined}
      {...(nativeFullscreenTarget && state.imageSrc
        ? {
            [IMAGE_NATIVE_FULLSCREEN_TARGET_ATTRIBUTE]: activeSrc,
          }
        : {})}
      onContextMenu={
        nativeFullscreenTarget
          ? (event: React.MouseEvent<HTMLDivElement>) => event.preventDefault()
          : undefined
      }
    >
      {state.isLoading && (
        <div className="absolute top-1/2 left-1/2 -translate-1/2">
          <Spinner className="size-6" role="status" aria-label="Loading" />
        </div>
      )}
      {state.imageSrc && (
        <Image
          className={cn("w-full h-full block object-contain", imageClassName)}
          src={state.imageSrc}
          decoding="async"
          loading="lazy"
          alt={alt}
          onLoad={logic.handleImageLoad}
          onError={logic.handleImageError}
          style={{
            opacity: state.isLoading ? 0 : 1,
          }}
        />
      )}
      {!state.isLoading && !state.imageSrc ? fallbackContent : null}
    </Container>
  );
};
export const renderImageResultCardContent = (
  params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
  const imageEntity = params.entity as ImageContentEntity;
  if (imageEntity.is_reference) {
    return {
      returnNull: true,
    };
  }
  if (
    params.isPendingSearchEntry &&
    params.pendingSearchEntryDisplay === "placeholder"
  ) {
    return {
      media: (
        <Skeleton
          className={cn(
            "block w-full aspect-video",
            params.viewMode === "list" && cn("h-21", "aspect-auto"),
            undefined,
          )}
        />
      ),
      children: null,
      tooltip: "Fetching shared image",
    };
  }
  const previewUrl = params.pendingImageUpload?.previewUrl;
  const userId = (params.props.userId as string) || params.currentUserId;
  const canonicalImageId =
    (
      imageEntity as ImageContentEntity & {
        contentEntityId?: string;
      }
    ).contentEntityId ?? imageEntity.id;
  const downloadUrl =
    previewUrl ??
    (userId
      ? getPublicImageUrl(
          {
            userId,
            imageId: canonicalImageId,
          },
          params.runtimeConfig,
        )
      : undefined);
  const spec: ContentTypeRenderSpec = {
    media: downloadUrl && (
      <ImageWithLoading
        src={downloadUrl}
        frameHeight="200px"
        $contentId={canonicalImageId}
        $isMatched={params.hasImageBackedMatch}
        nativeFullscreenTarget
        imageComponent="img"
        alt={imageEntity.source_title || imageEntity.description}
        bgModules={params.bgModules}
        browserFileService={params.props.services?.browserFile}
        imageClassName="object-cover object-center"
      />
    ),
    children: null,
    // A card without text: its fixed-height media decides its height.
    pretextTextBody: { kind: "never-clamped" },
  };
  if (params.pendingImageUpload?.status === "failed") {
    spec.tooltip =
      params.pendingImageUpload.errorMessage || "Image upload failed";
  } else if (params.pendingImageUpload?.status === "processing") {
    spec.tooltip = "Processing image";
  } else if (params.pendingImageUpload?.status === "uploading") {
    spec.tooltip = "Uploading image";
  }
  return spec;
};
