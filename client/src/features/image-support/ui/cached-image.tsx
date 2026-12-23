import type { CSSProperties, ElementType, ReactNode } from "react";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { useLogic } from "@/features/core/logic/use-logic";
import { isDirectUiSafeImageUrl } from "@/features/image-support/utils/direct-ui-safe-image-url";
import { CachedImageLogic } from "./cached-image-logic";
import {
  useResolvedImageCandidateWithBgModules,
  type UnavailableImageRetryOptions,
} from "./use-resolved-image-candidate";

export type CachedImageSourceMode = "resolved" | "direct";
export type CachedImageProps = {
  src?: string;
  fallbackSrc?: string;
  fallbackSrcs?: string[];
  maxAgeMs?: number;
  retryUnavailable?: UnavailableImageRetryOptions;
  retryUnavailableFallbackSrcs?: string[];
  alt?: string;
  className?: string;
  style?: CSSProperties;
  component?: ElementType;
  loadingFallback?: ReactNode;
  unavailableFallback?: ReactNode;
  shouldResolve?: boolean;
  sourceMode?: CachedImageSourceMode;
  bgModules?: ExtUIContextType["bgModules"];
};
const DIRECT_IMAGE_RESOLVER_FALLBACK_DELAY_MS = 2500;
export const CachedImage = (props: CachedImageProps) => {
  if (props.bgModules != null) {
    return <CachedImageWithBgModules {...props} bgModules={props.bgModules} />;
  }
  return <CachedImageWithHook {...props} />;
};
const CachedImageWithHook = (props: CachedImageProps) => {
  const { bgModules } = useUIContext();
  return <CachedImageWithBgModules {...props} bgModules={bgModules} />;
};
const CachedImageWithBgModules = ({
  src,
  fallbackSrc,
  fallbackSrcs,
  maxAgeMs,
  retryUnavailable,
  retryUnavailableFallbackSrcs,
  alt,
  className,
  style,
  component: Component = "img",
  loadingFallback,
  unavailableFallback,
  shouldResolve = true,
  sourceMode = "resolved",
  bgModules,
}: CachedImageProps & {
  bgModules: ExtUIContextType["bgModules"];
}) => {
  const candidateSources: {
    src: string;
    shouldRetryUnavailable: boolean;
  }[] = [src, fallbackSrc, ...(fallbackSrcs ?? [])]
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
    LogicClass: CachedImageLogic,
    deps: {},
    inputs: {
      candidateSourcesKey,
      candidateCount: candidateSources.length,
    },
  });
  const candidateIndex = state.candidateIndex;
  const activeCandidate = candidateSources[candidateIndex];
  const activeSrc = activeCandidate?.src;
  const shouldUseDirectSource =
    sourceMode === "direct" &&
    activeSrc != null &&
    isDirectUiSafeImageUrl(activeSrc);
  const activeRetryUnavailable = activeCandidate?.shouldRetryUnavailable
    ? retryUnavailable
    : undefined;
  const { resolvedSrc, status } = useResolvedImageCandidateWithBgModules(
    activeSrc,
    bgModules,
    {
      maxAgeMs,
      retryUnavailable: activeRetryUnavailable,
      profile: "thumbnail",
      enabled: !shouldUseDirectSource || state.shouldUseResolvedFallback,
      onChange: (change) =>
        logic.handleResolvedSourceChange({
          change,
          activeSrc,
          shouldUseDirectSource,
          fallbackDelayMs: DIRECT_IMAGE_RESOLVER_FALLBACK_DELAY_MS,
        }),
    },
  );
  const hasResolvedFallback =
    shouldUseDirectSource &&
    state.shouldUseResolvedFallback &&
    status === "ready" &&
    resolvedSrc != null;
  const imageSrc =
    shouldUseDirectSource && !hasResolvedFallback ? activeSrc : resolvedSrc;
  const shouldShowResolvedImage =
    (shouldUseDirectSource && !state.directLoadFailed && imageSrc != null) ||
    state.hasLoaded ||
    ((!shouldUseDirectSource || hasResolvedFallback) &&
      status === "ready" &&
      resolvedSrc != null);
  const shouldShowUnavailableFallback =
    unavailableFallback != null &&
    ((!shouldResolve && candidateSources.length === 0) ||
      (status === "unavailable" &&
        candidateIndex >= candidateSources.length - 1));
  if (shouldShowUnavailableFallback) {
    return <>{unavailableFallback}</>;
  }
  if (loadingFallback != null && !shouldShowResolvedImage) {
    return <>{loadingFallback}</>;
  }
  return (
    <Component
      src={imageSrc}
      decoding="async"
      loading="lazy"
      alt={alt}
      className={className}
      style={{
        ...style,
        opacity: shouldShowResolvedImage && imageSrc ? 1 : 0,
      }}
      onLoad={logic.handleImageLoad}
      onError={() => logic.handleImageError(shouldUseDirectSource)}
    />
  );
};
