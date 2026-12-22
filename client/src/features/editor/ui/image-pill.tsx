import { Empty, EmptyTitle } from "@/features/core/ui/coss/empty";
import { useContext, type FC } from "react";
import { Spinner } from "@/features/core/ui/coss/spinner";
import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { pill, primary } from "./node-class-names";
import { NodeViewWrapper } from "@tiptap/react";
import { useResolvedImageCandidateWithBgModules } from "@/features/core/live/ui/ui-capabilities";
import {
  type ImageContentEntity,
  type SelectorEntity,
} from "@app/common/features/page-interactions/types";
import { getPublicImageUrl } from "@app/common/features/image-support/utils/image-url";
import { MemexEditorContext } from "./contexts";
import {
  useMemexEditorRuntime,
  useReferencePillContentEntities,
} from "./reference-pill-entities";
import {
  createReferenceNavigation,
  getCanonicalImageId,
  resolveContentEntityByAnyId,
} from "./reference-navigation";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { ImageReferencePillLogic } from "./image-reference-pill-logic";
import { XIcon } from "@/features/icons/ui";
import { type MentionPillProps } from "./mention-pill-props";

export const ImagePill: FC<
  MentionPillProps & {
    mode: "big" | "small";
  }
> = ({ node, editor, deleteNode, resolvedData, mode }) => {
  const { logic } = useLogic({
    LogicClass: ImageReferencePillLogic,
    deps: {},
  });
  const { image: imageLogic } = logic.plugins;
  const imageState = useLogicState(imageLogic);
  const { hovered, imageSrc, isImageLoading, imageLoadFailed } = imageState;
  const { setHovered } = imageLogic;
  const contentId = node.attrs.contentId;
  const { services, globalLogic, bgModules } = useMemexEditorRuntime();
  const globalState = useLogicState(globalLogic);
  const globalUserId = globalState.user?.id;
  const isEditable = editor.isEditable;
  const { assetUserId } = useContext(MemexEditorContext);
  const userId = assetUserId ?? globalUserId;
  const imageId =
    (node.attrs.imageId as string | null) ||
    (resolvedData?.imageId as string | null) ||
    null;
  const contentEntitiesById = useReferencePillContentEntities([
    contentId,
    imageId,
  ]);
  const contentEntity = resolveContentEntityByAnyId<SelectorEntity>(
    contentEntitiesById,
    contentId,
  );
  const selectorImageId =
    contentEntity?.type === "selector"
      ? ((
          contentEntity as SelectorEntity & {
            image_id?: string;
            image?: string;
          }
        ).image_id ??
        (
          contentEntity as SelectorEntity & {
            image?: string;
          }
        ).image)
      : undefined;
  const imageLookupId = imageId ?? selectorImageId ?? contentId;
  const cachedEntity = resolveContentEntityByAnyId<ImageContentEntity>(
    contentEntitiesById,
    imageLookupId,
  );
  const resolvedImageId = getCanonicalImageId(cachedEntity, imageLookupId);
  const imageUrl =
    (node.attrs.imageUrl as string | null) ||
    (resolvedData?.imageUrl as string | null) ||
    (userId && resolvedImageId
      ? getPublicImageUrl(
          {
            userId,
            imageId: resolvedImageId,
          },
          services.runtimeConfig,
        )
      : null) ||
    null;
  const cachedDataUrl = cachedEntity?.original_url?.startsWith("data:")
    ? cachedEntity.original_url
    : cachedEntity?.source_url?.startsWith("data:")
      ? cachedEntity.source_url
      : imageUrl?.startsWith("data:")
        ? imageUrl
        : null;
  useResolvedImageCandidateWithBgModules(
    cachedDataUrl ? undefined : (imageUrl ?? undefined),
    bgModules,
    {
      enabled: mode !== "small",
      onChange: ({ resolvedSrc, status }) =>
        imageLogic.handleResolvedImageChange({
          sourceUrl: imageUrl,
          cachedDataUrl,
          status,
          resolvedSrc,
          missingSourceIsError: false,
        }),
    },
  );
  const comment =
    (node.attrs.comment as string | null) ||
    (resolvedData?.comment as string | null) ||
    "";
  const isError = comment === "Upload failed";
  const isUploading = !isError && !!imageSrc && imageSrc.startsWith("blob:");
  const canScrollToImageSelector = contentEntity?.type === "selector";
  if (mode === "small") {
    return (
      <NodeViewWrapper className="memex-reference" type="image">
        {
          <div
            className={cn(
              "group flex items-center cursor-pointer select-none w-full box-border p-1 mb-2 memex-reference-pill bg-muted",
              "memex-reference-pill--small-image w-fit h-5 py-0 px-4 text-sm inline-flex",
            )}
          >
            <>
              <span>🖼</span>
            </>
          </div>
        }
      </NodeViewWrapper>
    );
  }
  return (
    <NodeViewWrapper
      className="memex-reference"
      type="image"
      data-content-id={contentId}
    >
      {
        <div
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          className={`relative w-full overflow-hidden box-border border border-border bg-muted min-h-36 flex items-center justify-center cursor-default ${primary}`}
        >
          <>
            {canScrollToImageSelector && (
              <Button
                data-reference-primary-action={true}
                onClick={(event) =>
                  imageLogic.scrollToImageSelector(event, {
                    canScrollToImageSelector,
                    contentId,
                    navigation: createReferenceNavigation(globalLogic),
                    runtimeConfig: services.runtimeConfig,
                  })
                }
                variant={"ghost"}
                size="icon-xs"
                aria-label={"Show image"}
              />
            )}

            {hovered && isEditable && (
              <Button
                onClick={(e) => {
                  e.stopPropagation();
                  deleteNode();
                }}
                className={"absolute top-2 left-2 z-1"}
                variant={"ghost"}
                size={"icon-xs"}
                aria-label={"Remove image"}
              >
                <XIcon />
              </Button>
            )}
            {imageLoadFailed ? (
              <Empty className="absolute inset-0">
                <>
                  <EmptyTitle>Image unavailable</EmptyTitle>
                  {
                    <div className={cn("text-sm", "max-w-64")}>
                      <>This image is still uploading or could not be loaded.</>
                    </div>
                  }
                </>
              </Empty>
            ) : (
              <>
                {isImageLoading && (
                  <Spinner role={"status"} aria-label={"Loading"} />
                )}
                {imageSrc && (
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
                )}
                {!imageSrc && !isImageLoading && (
                  <div className={cn("text-sm", "text-muted-foreground")}>
                    No image
                  </div>
                )}
              </>
            )}
            {isUploading && (
              <div
                className={
                  "absolute inset-0 bg-background text-foreground flex items-center justify-center text-xs"
                }
              >
                <>Uploading…</>
              </div>
            )}
            {isError && (
              <div
                className={
                  "absolute inset-0 bg-background text-foreground flex items-center justify-center text-xs"
                }
              >
                <>Error uploading</>
              </div>
            )}
          </>
        </div>
      }
    </NodeViewWrapper>
  );
};
