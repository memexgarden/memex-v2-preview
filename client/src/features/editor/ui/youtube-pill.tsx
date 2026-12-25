import { YoutubeReferenceContent } from "./youtube-reference-content";
import { YoutubeScreenshotFrame } from "./youtube-screenshot-frame";
import { Empty, EmptyTitle } from "@/features/core/ui/coss/empty";
import { useContext, type FC } from "react";
import { Spinner } from "@/features/core/ui/coss/spinner";
import { Button } from "@/features/core/ui/coss/button";
import { Badge } from "@/features/core/ui/coss/badge";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { timestampBadgeStyles, pill, primary } from "./node-class-names";
import { NodeViewWrapper } from "@tiptap/react";
import Icon from "@/features/core/ui/components/icon";
import { formatSecondsToHHMMSS } from "@app/common/features/core/utils/format-time";
import { useResolvedImageCandidateWithBgModules } from "@/features/core/live/ui/ui-capabilities";
import {
  type ContentEntity,
  type ImageContentEntity,
  type SelectorEntity,
  type YoutubeContentEntity,
} from "@app/common/features/page-interactions/types";
import { getPublicImageUrl } from "@app/common/features/image-support/utils/image-url";
import { MemexEditorContext, MemexReferenceEmbedModeContext } from "./contexts";
import {
  useMemexContentEntityResolver,
  useMemexEditorRuntime,
  useReferencePillContentEntities,
} from "./reference-pill-entities";
import { getYoutubeScreenshotRecoveryState } from "../utils/youtube-screenshot-recovery";
import {
  buildInlineYoutubeEmbedUrl,
  createReferenceMediaNavigation,
  getCanonicalImageId,
  resolveContentEntityByAnyId,
} from "./reference-navigation";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { YoutubeReferencePillLogic } from "./youtube-reference-pill-logic";
import {
  type ReferenceNodeViewEditor,
  type ReferenceNodeViewProps,
} from "../utils/reference-node-view";
import { XIcon } from "@/features/icons/ui";
import {
  YOUTUBE_TIMESTAMP_REFERENCE_TYPES,
  resolveYoutubeVideoId,
} from "./youtube-reference-logic";
import {
  getContentEntityIdentityIds,
  doIdentitySetsOverlap,
  getSelectorTargetIdentityIds,
  getSelectorTargetIdentityKey,
} from "./reference-identity-logic";
import { type MentionPillProps } from "./mention-pill-props";

// Tiptap gives a node view one getPos function for its whole life. The
// document is an argument so that a cached call is redone for each new
// document, the only time this node's position can change.
function getNodePositionInDocument(
  _doc: ReferenceNodeViewEditor["state"]["doc"],
  getPos: ReferenceNodeViewProps["getPos"],
): number | undefined {
  return getPos();
}
export const YoutubePill: FC<
  MentionPillProps & {
    mode: "big" | "small";
  }
> = ({
  node,
  editor,
  deleteNode,
  getPos,
  resolvedData,
  isLoading,
  isError,
  mode,
}) => {
  const {
    title,
    startTime,
    endTime,
    favicon,
    contentId,
    imageUrl,
    speakerId,
    youtubeId: runtimeYoutubeId,
    url,
    imageId,
  } = {
    ...node.attrs,
    ...resolvedData,
  };
  const referenceEmbedMode = useContext(MemexReferenceEmbedModeContext);
  const { services, globalLogic, bgModules } = useMemexEditorRuntime();
  const globalState = useLogicState(globalLogic);
  const globalUserId = globalState.user?.id;
  const globalCurrentContentEntity = globalState.currentContentEntity;
  const contentEntityResolver = useMemexContentEntityResolver();
  const { editorContext, currentContentEntityId, onReferenceActivate } =
    useContext(MemexEditorContext);
  const { assetUserId } = useContext(MemexEditorContext);
  const userId = assetUserId ?? globalUserId;
  const imageLookupId = imageId || contentId;
  const contentEntities = useReferencePillContentEntities([
    imageLookupId,
    contentId,
    currentContentEntityId ?? globalCurrentContentEntity,
  ]);
  const cachedEntity = resolveContentEntityByAnyId<ImageContentEntity>(
    contentEntities,
    imageLookupId,
  );
  const resolvedImageId = getCanonicalImageId(cachedEntity, imageLookupId);
  const primaryUrl =
    imageUrl ||
    (userId && resolvedImageId
      ? getPublicImageUrl(
          {
            userId,
            imageId: resolvedImageId,
          },
          services.runtimeConfig,
        )
      : null);
  const cachedDataUrl = cachedEntity?.original_url?.startsWith("data:")
    ? cachedEntity.original_url
    : cachedEntity?.source_url?.startsWith("data:")
      ? cachedEntity.source_url
      : null;
  const currentContentId = globalCurrentContentEntity;
  const contentEntity = resolveContentEntityByAnyId<SelectorEntity>(
    contentEntities,
    contentId,
  );
  const targetEntity =
    contentEntity?.target_entity ??
    resolveContentEntityByAnyId<ContentEntity>(
      contentEntities,
      contentEntity?.target_id,
    );
  const youtubeId = resolveYoutubeVideoId(
    runtimeYoutubeId,
    url,
    contentEntity?.url,
    contentEntity?.external_id,
    (targetEntity as YoutubeContentEntity | undefined)?.url,
    (targetEntity as YoutubeContentEntity | undefined)?.external_id,
    (targetEntity as YoutubeContentEntity | undefined)?.id,
  );
  const firstReferencedTime = Number(startTime);
  const currentNodePosition = getNodePositionInDocument(
    editor.state.doc,
    getPos,
  );
  const referenceTargetIdentityKey =
    contentEntity?.type === "selector"
      ? getSelectorTargetIdentityKey({
          contentEntities,
          selector: contentEntity,
        })
      : youtubeId
        ? `youtube:${youtubeId}`
        : null;
  let firstYoutubeTimestampReferencePosition: number | null = null;
  const firstYoutubeReferencePositionByTarget = new Map<string, number>();
  const youtubeReferenceTargetIdentityKeys = new Set<string>();
  editor.state.doc.descendants((candidateNode, position) => {
    if (
      !["memex-block-reference", "memex-inline-reference"].includes(
        candidateNode.type.name,
      ) ||
      candidateNode.attrs.referenceType === "youtube-screenshot" ||
      !YOUTUBE_TIMESTAMP_REFERENCE_TYPES.has(candidateNode.attrs.referenceType)
    ) {
      return true;
    }
    if (firstYoutubeTimestampReferencePosition == null) {
      firstYoutubeTimestampReferencePosition = position;
    }
    const candidateContentId =
      typeof candidateNode.attrs.contentId === "string"
        ? candidateNode.attrs.contentId
        : undefined;
    const candidateEntity = resolveContentEntityByAnyId<SelectorEntity>(
      contentEntities,
      candidateContentId,
    );
    const candidateTargetIdentityKey =
      candidateEntity?.type === "selector"
        ? getSelectorTargetIdentityKey({
            contentEntities,
            selector: candidateEntity,
          })
        : typeof candidateNode.attrs.youtubeId === "string"
          ? `youtube:${candidateNode.attrs.youtubeId}`
          : typeof candidateNode.attrs.url === "string"
            ? `youtube-url:${candidateNode.attrs.url}`
            : candidateContentId
              ? `content:${candidateContentId}`
              : null;
    if (candidateTargetIdentityKey) {
      youtubeReferenceTargetIdentityKeys.add(candidateTargetIdentityKey);
      if (
        !firstYoutubeReferencePositionByTarget.has(candidateTargetIdentityKey)
      ) {
        firstYoutubeReferencePositionByTarget.set(
          candidateTargetIdentityKey,
          position,
        );
      }
    }
    return false;
  });
  const isFirstYoutubeTimestampReference =
    firstYoutubeTimestampReferencePosition == null ||
    currentNodePosition == null ||
    currentNodePosition === firstYoutubeTimestampReferencePosition;
  const isFirstYoutubeReferenceForTarget =
    referenceTargetIdentityKey == null ||
    currentNodePosition == null ||
    currentNodePosition ===
      firstYoutubeReferencePositionByTarget.get(referenceTargetIdentityKey);
  const resolvedCurrentContentEntityId =
    currentContentEntityId ?? globalCurrentContentEntity;
  const currentContentEntity = resolvedCurrentContentEntityId
    ? resolveContentEntityByAnyId(
        contentEntities,
        resolvedCurrentContentEntityId,
      )
    : null;
  const referenceTargetsCurrentContent =
    contentEntity?.type === "selector" &&
    doIdentitySetsOverlap(
      getSelectorTargetIdentityIds({
        contentEntities,
        selector: contentEntity,
      }),
      getContentEntityIdentityIds(
        currentContentEntity,
        resolvedCurrentContentEntityId,
      ),
    );
  const referencesMultipleYoutubeVideos =
    youtubeReferenceTargetIdentityKeys.size > 1;
  const shouldRenderCurrentPageTimestampOnly =
    mode === "big" &&
    resolvedData.referenceType !== "youtube-screenshot" &&
    referenceTargetsCurrentContent &&
    !referencesMultipleYoutubeVideos;
  const usesInlineYoutubeEmbedPresentation =
    mode === "big" &&
    referenceEmbedMode === "inline-youtube" &&
    resolvedData.referenceType !== "youtube-screenshot" &&
    youtubeId != null &&
    startTime !== null &&
    startTime !== undefined &&
    Number.isFinite(firstReferencedTime);
  const shouldRenderInlineYoutubeEmbed =
    usesInlineYoutubeEmbedPresentation &&
    isFirstYoutubeTimestampReference &&
    !referenceTargetsCurrentContent;
  const shouldRenderInlineYoutubeTimestampOnly =
    (shouldRenderCurrentPageTimestampOnly ||
      (usesInlineYoutubeEmbedPresentation &&
        !isFirstYoutubeReferenceForTarget)) &&
    !isError;
  const recoveryState = getYoutubeScreenshotRecoveryState({
    referenceType: resolvedData.referenceType,
    youtubeId,
    currentPageUrl: window.location.href,
  });
  const { logic: youtubeLogic } = useLogic({
    LogicClass: YoutubeReferencePillLogic,
    deps: {},
    inputs: {
      editor,
      nodeAttrs: node.attrs,
      resolvedData,
      contentId,
      imageLookupId,
      youtubeId,
      startTime,
      endTime,
      contentEntity,
      targetEntity,
      currentContentId,
      usesInlineYoutubeEmbedPresentation,
      canRetryScreenshotOnCurrentPage: recoveryState.canRetryOnCurrentPage,
      editorContext,
      onReferenceActivate,
      contentEntityResolver,
      navigation: createReferenceMediaNavigation(globalLogic),
      services,
      bgModules,
      getUserId: () => globalLogic.state.user?.id,
    },
  });
  const { image: imageLogic } = youtubeLogic.plugins;
  const imageState = useLogicState(imageLogic);
  const {
    hovered,
    imageSrc,
    isImageLoading,
    imageLoadFailed,
    retryScreenshotState,
  } = imageState;
  const { setHovered, inlineYoutubeIframeRef } = imageLogic;
  useResolvedImageCandidateWithBgModules(
    cachedDataUrl ? undefined : (primaryUrl ?? undefined),
    bgModules,
    {
      enabled:
        mode !== "small" && resolvedData.referenceType === "youtube-screenshot",
      onChange: ({ resolvedSrc, status }) =>
        imageLogic.handleResolvedImageChange({
          sourceUrl: primaryUrl,
          cachedDataUrl,
          status,
          resolvedSrc,
          missingSourceIsError: true,
        }),
    },
  );
  if (mode === "small") {
    return (
      <NodeViewWrapper
        className="memex-reference"
        type="youtube-range-selector"
        data-content-id={contentId}
      >
        {
          <span
            className={`${pill} memex-reference-pill--small-text-selector ${timestampBadgeStyles} inline-flex min-w-fit gap-1.5 mx-0.5 ${primary}`}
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

              {startTime !== null && startTime !== undefined && (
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
                  <span>{formatSecondsToHHMMSS(Number(startTime))}</span>
                  {endTime !== null && endTime !== undefined && (
                    <>
                      {" - "}
                      <span>{formatSecondsToHHMMSS(Number(endTime))}</span>
                    </>
                  )}
                </>
              )}
            </>
          </span>
        }
      </NodeViewWrapper>
    );
  }
  if (isLoading) {
    return (
      <NodeViewWrapper
        className="memex-reference"
        type="youtube-range-selector"
        data-content-id={contentId}
      >
        {
          <div
            data-reference-loading={"true"}
            className={cn(
              "group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted",
              cn(
                `memex-reference-pill--big-youtube w-full py-0.5 px-3 gap-1 justify-between bg-muted min-h-8 ${primary}`,
                undefined,
              ),
            )}
          />
        }
      </NodeViewWrapper>
    );
  }
  if (shouldRenderInlineYoutubeTimestampOnly) {
    return (
      <NodeViewWrapper
        className="memex-reference"
        type="youtube-range-selector"
        data-content-id={contentId}
        style={{
          display: "inline-flex",
          width: "auto",
        }}
      >
        {
          <span className="mr-1 inline-flex items-center">
            <>
              {
                <Button
                  type={"button"}
                  onClick={(event) => youtubeLogic.seekToTime(event, startTime)}
                  aria-label={`Jump to start time ${formatSecondsToHHMMSS(Number(startTime))}`}
                  className={
                    "h-auto inline-flex items-center min-h-6 whitespace-nowrap"
                  }
                  variant={"ghost"}
                  size={"sm"}
                >
                  {formatSecondsToHHMMSS(Number(startTime))}
                </Button>
              }
              {endTime !== null && endTime !== undefined && (
                <>
                  {
                    <span
                      className={cn(
                        "text-sm",
                        "text-muted-foreground",
                        "select-none",
                      )}
                    >
                      <>–</>
                    </span>
                  }
                  {
                    <Button
                      type={"button"}
                      onClick={(event) =>
                        youtubeLogic.seekToTime(event, endTime)
                      }
                      aria-label={`Jump to end time ${formatSecondsToHHMMSS(Number(endTime))}`}
                      className={
                        "h-auto inline-flex items-center min-h-6 whitespace-nowrap"
                      }
                      variant={"ghost"}
                      size={"sm"}
                    >
                      {formatSecondsToHHMMSS(Number(endTime))}
                    </Button>
                  }
                </>
              )}
            </>
          </span>
        }
      </NodeViewWrapper>
    );
  }
  return (
    <NodeViewWrapper
      className="memex-reference"
      type="youtube-range-selector"
      data-content-id={contentId}
    >
      {resolvedData.referenceType === "youtube-screenshot" && (
        <YoutubeScreenshotFrame
          imageLogic={imageLogic}
          imageState={imageState}
          youtubeLogic={youtubeLogic}
          canRetryOnCurrentPage={recoveryState.canRetryOnCurrentPage}
          cachedDataUrl={cachedDataUrl}
        />
      )}
      <YoutubeReferenceContent
        shouldRenderInlineYoutubeEmbed={shouldRenderInlineYoutubeEmbed}
        setHovered={setHovered}
        youtubeLogic={youtubeLogic}
        startTime={startTime}
        endTime={endTime}
        speakerId={speakerId}
        youtubeId={youtubeId}
        inlineYoutubeIframeRef={inlineYoutubeIframeRef}
        firstReferencedTime={firstReferencedTime}
        title={title}
        hovered={hovered}
        isEditable={editor.isEditable}
        deleteNode={deleteNode}
        isError={isError}
      />
    </NodeViewWrapper>
  );
};
