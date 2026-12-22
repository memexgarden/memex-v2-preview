import type { FC, RefObject } from "react";
import { Button } from "@/features/core/ui/coss/button";
import { Badge } from "@/features/core/ui/coss/badge";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { primary } from "./node-class-names";
import Icon from "@/features/core/ui/components/icon";
import { formatSecondsToHHMMSS } from "@app/common/features/core/utils/format-time";
import { buildInlineYoutubeEmbedUrl } from "./reference-navigation";
import { type ReferenceNodeViewProps } from "../utils/reference-node-view";
import { XIcon } from "@/features/icons/ui";
import { type YoutubeReferencePillLogic } from "./youtube-reference-pill-logic";

export const YoutubeReferenceContent: FC<{
  shouldRenderInlineYoutubeEmbed: boolean;
  setHovered: (hovered: boolean) => void;
  youtubeLogic: YoutubeReferencePillLogic;
  startTime: unknown;
  endTime: unknown;
  speakerId: unknown;
  youtubeId: string | undefined;
  inlineYoutubeIframeRef: RefObject<HTMLIFrameElement | null>;
  firstReferencedTime: number;
  title: unknown;
  hovered: boolean;
  isEditable: boolean;
  deleteNode: ReferenceNodeViewProps["deleteNode"];
  isError: boolean | undefined;
}> = ({
  shouldRenderInlineYoutubeEmbed,
  setHovered,
  youtubeLogic,
  startTime,
  endTime,
  speakerId,
  youtubeId,
  inlineYoutubeIframeRef,
  firstReferencedTime,
  title,
  hovered,
  isEditable,
  deleteNode,
  isError,
}) => {
  return (
    <div
      data-inline-youtube-embed={
        shouldRenderInlineYoutubeEmbed ? "true" : undefined
      }
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      data-reference-loading={undefined}
      className={cn(
        "group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted",
        cn(
          `memex-reference-pill--big-youtube w-full py-0.5 px-3 gap-1 justify-between bg-muted ${primary}`,
          shouldRenderInlineYoutubeEmbed &&
            "flex-col items-stretch p-0 gap-0 overflow-hidden",
        ),
      )}
    >
      <>
        {
          <Button
            data-reference-primary-action={true}
            onClick={(event) => youtubeLogic.seekToTime(event, startTime)}
            variant={"ghost"}
            size="icon-xs"
            aria-label={"Open YouTube reference"}
          />
        }

        {shouldRenderInlineYoutubeEmbed && youtubeId != null ? (
          <div
            className={
              "relative w-full aspect-video overflow-hidden bg-background border-b"
            }
          >
            <>
              {
                // oxlint-disable-next-line react/iframe-missing-sandbox -- YouTube embed player requires both scripts and same-origin access to play and receive postMessage seek commands
                <iframe
                  ref={inlineYoutubeIframeRef}
                  data-memex-inline-youtube-player={"true"}
                  src={buildInlineYoutubeEmbedUrl({
                    youtubeId,
                    startTime: firstReferencedTime,
                  })}
                  title={
                    typeof title === "string" && title.trim()
                      ? `YouTube video: ${title.trim()}`
                      : "Referenced YouTube video"
                  }
                  loading={"lazy"}
                  allow={
                    "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  }
                  referrerPolicy={"strict-origin-when-cross-origin"}
                  allowFullScreen={true}
                  className={"absolute inset-0 size-full border-0"}
                />
              }
            </>
          </div>
        ) : null}
        {
          <div
            className={cn(
              "flex items-center w-full min-w-0 gap-1 justify-between",
              shouldRenderInlineYoutubeEmbed && "min-h-8 px-3 py-0.5",
            )}
          >
            <>
              {
                <div
                  className={"flex items-center gap-2 flex-1 overflow-hidden"}
                >
                  <>
                    {
                      <div
                        className={`memex-reference-icon flex items-center justify-center size-5 ${primary}`}
                      >
                        <>
                          {hovered && isEditable ? (
                            <Button
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteNode();
                              }}
                              variant={"secondary"}
                              size={"icon-sm"}
                            >
                              <XIcon className="shrink-0" />
                            </Button>
                          ) : (
                            <Icon
                              originalImage
                              icon="youtubeLogo"
                              size="20px"
                            />
                          )}
                        </>
                      </div>
                    }
                    {
                      <span
                        className={cn(
                          "text-sm",
                          "memex-reference-title truncate",
                        )}
                      >
                        <>{isError ? "Reference not found" : title}</>
                      </span>
                    }
                  </>
                </div>
              }
              {!isError && startTime !== null && startTime !== undefined && (
                <div className={"flex items-center gap-1.5 shrink-0"}>
                  <>
                    {speakerId != null && String(speakerId).trim() && (
                      <Badge
                        className={
                          "inline-flex items-center justify-center w-3.5 h-4 min-w-3.5 box-border whitespace-nowrap"
                        }
                      >
                        <>{String(speakerId).trim()}</>
                      </Badge>
                    )}
                    {shouldRenderInlineYoutubeEmbed ? (
                      <Button
                        type={"button"}
                        onClick={(event) =>
                          youtubeLogic.seekToTime(event, startTime)
                        }
                        aria-label={`Jump to start time ${formatSecondsToHHMMSS(Number(startTime))}`}
                        className={"h-auto whitespace-normal"}
                        variant={"ghost"}
                        size={"sm"}
                      >
                        {formatSecondsToHHMMSS(Number(startTime))}
                      </Button>
                    ) : (
                      <Badge>{formatSecondsToHHMMSS(Number(startTime))}</Badge>
                    )}
                    {endTime !== null && endTime !== undefined && (
                      <Button
                        type={"button"}
                        onClick={(event) =>
                          youtubeLogic.seekToTime(event, endTime)
                        }
                        aria-label={`Jump to end time ${formatSecondsToHHMMSS(Number(endTime))}`}
                        className={"h-auto whitespace-normal"}
                        variant={"ghost"}
                        size={"sm"}
                      >
                        {formatSecondsToHHMMSS(Number(endTime))}
                      </Button>
                    )}
                  </>
                </div>
              )}
            </>
          </div>
        }
      </>
    </div>
  );
};
