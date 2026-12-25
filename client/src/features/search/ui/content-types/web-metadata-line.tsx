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
  const hasSource =
    showFaviconSkeleton ||
    hasFavicon ||
    metadataParts.length > 0 ||
    trailing != null;
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0",
        "w-full box-border min-h-0",
        !omitTextSpacing && "mb-3",
      )}
    >
      {hasSource && (
        <div className="flex items-center gap-1.5 min-w-0 max-w-full">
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
        </div>
      )}
      {listMetadataTags ? (
        <div
          data-testid="list-metadata-tags"
          className={cn(
            // Beside the source when all tags fit there or 192px are free.
            "flex items-center grow basis-48 min-w-0 max-w-max result-card-header-tags",
            "[&_[data-result-card-tag-pill='true']]:items-center",
            // The card cuts what is outside its text box, so the ring is inside.
            "**:focus-visible:ring-inset **:focus-visible:ring-offset-0",
            // A tag gives its remove button the room that the line lacks.
            "*:min-w-0 [&_[data-slot='group']]:max-w-full [&_[data-slot='group']>button:first-child]:min-w-0",
            "[&_[data-slot='group']>button:first-child]:shrink [&_[data-slot='group']>button:first-child]:justify-start",
            "[&_[data-slot='group']>button:first-child]:overflow-x-clip",
            // Counts the remove button before it shows, so that the tags do
            // not move below the source while the pointer is on one.
            "after:w-7.25 after:grow after:basis-0 has-[[aria-label^='Remove_']]:after:hidden",
          )}
        >
          {listMetadataTags}
        </div>
      ) : null}
    </div>
  );
};
