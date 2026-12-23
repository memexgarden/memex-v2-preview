import { Empty, EmptyTitle } from "@/features/core/ui/coss/empty";
import { type FC } from "react";
import { Spinner } from "@/features/core/ui/coss/spinner";
import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { type YoutubeReferencePillLogic } from "./youtube-reference-pill-logic";
import {
  type ImageReferencePillPlugin,
  type ImageReferencePillState,
} from "./image-reference-pill-plugin";

export const YoutubeScreenshotFrame: FC<{
  imageLogic: ImageReferencePillPlugin;
  imageState: ImageReferencePillState;
  youtubeLogic: YoutubeReferencePillLogic;
  canRetryOnCurrentPage: boolean;
  cachedDataUrl: string | null;
}> = ({
  imageLogic,
  imageState,
  youtubeLogic,
  canRetryOnCurrentPage,
  cachedDataUrl,
}) => {
  const { imageSrc, isImageLoading, imageLoadFailed, retryScreenshotState } =
    imageState;
  return (
    <div
      className={
        "w-full aspect-video bg-muted overflow-hidden relative flex items-center justify-center mb-2"
      }
    >
      <>
        {imageLoadFailed ? (
          <Empty className="absolute inset-0">
            <>
              <EmptyTitle>Screenshot unavailable</EmptyTitle>
              {
                <div className={cn("text-sm", "max-w-64")}>
                  <>
                    {canRetryOnCurrentPage
                      ? "Regenerate this frame from the current YouTube video."
                      : "This screenshot can only be regenerated from the original YouTube video."}
                  </>
                </div>
              }
              {canRetryOnCurrentPage ? (
                <Button
                  onClick={youtubeLogic.retryScreenshot}
                  variant={"default"}
                  size={"sm"}
                  disabled={retryScreenshotState === "running"}
                >
                  {retryScreenshotState === "running"
                    ? "Retrying..."
                    : "Retry screenshot"}
                </Button>
              ) : (
                <Button
                  onClick={youtubeLogic.openSourceVideo}
                  variant={"outline"}
                  size={"sm"}
                >
                  {"Open video"}
                </Button>
              )}
            </>
          </Empty>
        ) : (
          <>
            {isImageLoading && (
              <Spinner role={"status"} aria-label={"Loading"} />
            )}
            {
              <img
                src={imageSrc}
                alt={""}
                onLoad={imageLogic.handleImageLoad}
                onError={() => imageLogic.handleImageError(cachedDataUrl)}
                className={"w-full h-auto block object-contain"}
                style={{
                  display: isImageLoading ? "none" : "block",
                }}
              />
            }
          </>
        )}
      </>
    </div>
  );
};
