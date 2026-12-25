import type { ReactNode } from "react";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { ResultCardViewMode } from "../result-cards/logic";
import { Skeleton } from "@/features/core/ui/coss/skeleton";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { GlobeIcon } from "@/features/icons/ui";
import {
  FAVICON_IMAGE_CACHE_TTL_MS,
  getFaviconCandidateSources,
} from "../../utils/search-snippets";
import { trimNonEmptyString } from "../result-cards/utils/top-level-helpers";
import { CachedImage } from "@/features/image-support/ui/cached-image";

export const ResultCardTitleRow = ({
  icon,
  viewMode,
  children,
}: {
  icon?: ReactNode;
  viewMode?: ResultCardViewMode;
  children: ReactNode;
}) => (
  <div
    data-result-card-mobile-action-target="true"
    className={cn(
      "flex items-center gap-3 min-w-0 shrink-0",
      viewMode === "list" ? "mr-24 mb-1.5" : "mb-2",
    )}
  >
    {icon}
    <div
      data-result-card-mobile-action-target="true"
      className={cn(
        "text-base leading-none font-medium text-foreground whitespace-nowrap overflow-hidden text-ellipsis flex-1 min-w-0",
      )}
    >
      {children}
    </div>
  </div>
);
type WebMetadataLineProps = {
  omitTextSpacing?: boolean;
  faviconCandidates?: ReturnType<typeof getFaviconCandidateSources>;
  hasFavicon: boolean;
  showFaviconSkeleton?: boolean;
  displayDomain?: string;
  displayAuthor?: string;
  displayPublishedDate?: string;
  shouldResolveImages?: boolean;
  bgModules?: ExtUIContextType["bgModules"];
  listMetadataTags?: React.ReactNode;
  trailing?: ReactNode;
};
export const WebFaviconLoadingFallback = ({ height }: { height: string }) => (
  <GlobeIcon size={height} className="shrink-0 text-muted-foreground" />
);
export const WebMetadataLine = ({
  omitTextSpacing,
  faviconCandidates,
  hasFavicon,
  showFaviconSkeleton = false,
  displayDomain,
  displayAuthor,
  displayPublishedDate,
  shouldResolveImages,
  bgModules,
  listMetadataTags,
  trailing,
}: WebMetadataLineProps) => {
  const metadataParts = [
    displayDomain,
    displayAuthor,
    displayPublishedDate,
  ].filter((part): part is string => trimNonEmptyString(part) != null);
  if (
    !hasFavicon &&
    !showFaviconSkeleton &&
    metadataParts.length === 0 &&
    listMetadataTags == null &&
    trailing == null
  ) {
    return null;
  }
  return (
    <div
      className={cn(
        "flex items-center gap-1.5 min-w-0",
        "w-full box-border min-h-0",
        !omitTextSpacing && "mb-3",
      )}
    >
      {showFaviconSkeleton ? (
        <Skeleton
          data-testid="pending-import-favicon-skeleton"
          className="block w-4.5 h-4.5 shrink-0"
        />
      ) : (
        hasFavicon &&
        faviconCandidates && (
          <span
            className={cn(
              "inline-flex items-center justify-center w-4.5 h-4.5 shrink-0 overflow-hidden",
            )}
          >
            <CachedImage
              src={faviconCandidates.src}
              fallbackSrcs={faviconCandidates.fallbackSrcs}
              retryUnavailable={{
                maxAttempts: 5,
                intervalMs: 5_000,
              }}
              retryUnavailableFallbackSrcs={
                faviconCandidates.retryUnavailableFallbackSrcs
              }
              maxAgeMs={FAVICON_IMAGE_CACHE_TTL_MS}
              component="img"
              loadingFallback={<WebFaviconLoadingFallback height="18px" />}
              shouldResolve={shouldResolveImages}
              bgModules={bgModules}
              className="w-4.5 h-4.5 shrink-0 object-contain"
            />
          </span>
        )
      )}
      {metadataParts.length > 0 && (
        <span
          className={cn(
            "inline-flex items-center gap-1.5 min-w-0 text-sm leading-none font-normal text-foreground/70",
          )}
        >
          {metadataParts.map((part, index) => (
            <span
              key={`${part}-${index}`}
              className={cn("inline-flex items-center gap-1.5 min-w-0")}
            >
              {index > 0 && (
                <span aria-hidden="true" className={cn("flex-none")}>
                  ·
                </span>
              )}
              <span
                className={cn(
                  "min-w-0 overflow-hidden text-ellipsis whitespace-nowrap",
                )}
              >
                {part}
              </span>
            </span>
          ))}
        </span>
      )}
      {trailing}
      {listMetadataTags ? (
        <div
          data-testid="list-metadata-tags"
          className={cn(
            "flex items-center shrink-0 min-w-min not-first:max-w-1/2 not-first:ml-1.5 result-card-header-tags",
          )}
        >
          {listMetadataTags}
        </div>
      ) : null}
    </div>
  );
};
