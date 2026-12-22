import type {
  ContentTypeRenderParams,
  ContentTypeRenderSpec,
} from "./render-spec";
import { ExtUIContextType } from "@/ui-scripts/types";
import { type MemexContentEntityResolver } from "@/ui-scripts/content-entity-resolver";
import type { EditorConfirmEditOptions } from "@/features/dashboard/types";
import { ContentEntity } from "@app/common/features/page-interactions/types";
import { cn } from "@/features/core/ui/coss/lib/utils";
import {
  AnnotationEntity,
  getContentEntityReferenceIds,
} from "@app/common/features/page-interactions/types";
import { useLogic } from "@/features/core/logic/use-logic";
import type React from "react";
import { useLayoutEffect } from "react";
import type { MemexEditorRef } from "@/features/editor/types";
import { AnnotationEditor } from "@/features/annotations/ui/annotation-editor";
import { MemexStaticContent } from "@/ui-scripts/ui-capabilities";
import { useUIContext } from "@/ui-scripts/context-provider";
import { getSafeJsonContent } from "../utils/safe-content";
import { resolveEntityFromCache } from "../result-cards/logic";
import {
  useBrowseResultReferenceCache,
  useSearchResultDetails,
} from "../result-cards/search-result-details";
import { getAnnotationResultContentReadinessKey } from "../result-cards/utils/top-level-helpers";
import {
  getAnnotationEditorReferenceIds,
  mergeReferenceIds,
} from "../result-cards/utils/annotation-reference-helpers";
import {
  EDITABLE_DOCUMENT_CLASS_NAME,
  FOLDED_SELECTOR_CLAMP_CLASS_NAME,
  FOLDED_TEXT_CLAMP_CLASS_NAME,
  READ_ONLY_DOCUMENT_CLASS_NAME,
} from "./annotation-document-class-names";
import { renderMarkdownBlockquotesInReadOnlyContent } from "../../utils/annotation-blockquotes";
import { AnnotationContentLogic } from "./annotation-content-logic";
import {
  getAnnotationPreviewModel,
  type AnnotationPreviewModel,
} from "../../utils/annotation-preview-model";
export {
  RowMediaPlaceholder,
  TweetAuthorMediaPlaceholder,
} from "./row-media-placeholders";

const STABLE_NOOP = () => {};
export type ResultCardAnnotationHydrationState =
  "idle" | "running" | "success" | "partial-error";
type ShrinkableTextBodyRenderProps = {
  textBodyRef?: React.Ref<HTMLDivElement>;
  isTextBodyClamped?: boolean;
  isPreviewCollapsed?: boolean;
  collapsedTextLines?: number;
};
export const AnnotationContent = ({
  entity,
  query = "",
  contentEntitiesById: scopedContentEntities,
  referencesByContentEntityId,
  currentUserId,
  readOnlyEditorRuntime,
  contentEntityResolver,
  currentContentEntityId,
  annotationHydrationState: scopedHydrationState = "settled",
  editable = false,
  editorId,
  editorRef,
  composerFooter,
  onConfirm,
  onCancel,
  onContentReadyForShrinkMeasurement,
  onShrinkMeasurementPending,
  contentReadinessKey,
  onAnnotationContentReady,
  textBodyRef,
  isPreviewCollapsed = false,
  previewModel: scopedPreviewModel = null,
}: {
  entity: AnnotationEntity;
  query?: string;
  contentEntitiesById: Record<string, ContentEntity>;
  referencesByContentEntityId: ExtUIContextType["globalState"]["referencesByContentEntityId"];
  currentUserId?: string;
  readOnlyEditorRuntime?: ExtUIContextType;
  contentEntityResolver?: MemexContentEntityResolver;
  currentContentEntityId?: string;
  annotationHydrationState?: ResultCardAnnotationHydrationState | "settled";
  editable?: boolean;
  editorId?: string;
  editorRef?: React.Ref<MemexEditorRef>;
  composerFooter?: React.ReactNode;
  onConfirm?: (options?: EditorConfirmEditOptions) => void;
  onCancel?: () => void;
  onContentReadyForShrinkMeasurement?: () => void;
  onShrinkMeasurementPending?: () => void;
  contentReadinessKey: string;
  onAnnotationContentReady?: (readinessKey: string) => void;
  previewModel?: AnnotationPreviewModel | null;
} & ShrinkableTextBodyRenderProps) => {
  const { cache, onLayoutChange, isBrowseResult } =
    useBrowseResultReferenceCache();
  const { contentId, state: details } = useSearchResultDetails();
  const context = useUIContext();
  const annotationHydrationState =
    isBrowseResult && contentId != null
      ? (details.browseReferenceStateByContentEntityId[contentId] ?? "success")
      : scopedHydrationState;
  const hydratedAnnotationEntity = resolveEntityFromCache(
    scopedContentEntities,
    entity.id,
  );
  const annotationEntity =
    hydratedAnnotationEntity?.type === "annotation"
      ? (hydratedAnnotationEntity as AnnotationEntity)
      : entity;
  const references =
    (isBrowseResult
      ? cache.referencesByContentEntityId[annotationEntity.id]
      : undefined) ?? referencesByContentEntityId[annotationEntity.id];
  const relatedContentIds = getContentEntityReferenceIds(
    references?.contentEntityIds,
  );
  const editorReferenceIds = getAnnotationEditorReferenceIds(
    annotationEntity.content,
  );
  const inlineReferenceIds = mergeReferenceIds(
    relatedContentIds,
    editorReferenceIds,
  );
  const contentEntitiesById = { ...scopedContentEntities };
  if (isBrowseResult) {
    for (const id of inlineReferenceIds) {
      const reference = cache.contentEntities[id];
      if (reference == null) continue;
      contentEntitiesById[id] = reference;
      const target =
        reference.type === "selector" && reference.target_id != null
          ? cache.contentEntities[reference.target_id]
          : undefined;
      if (target != null) contentEntitiesById[target.id] = target;
    }
  }
  const previewModel = isBrowseResult
    ? getAnnotationPreviewModel({
        annotationContent: annotationEntity.content,
        contentEntitiesById,
      })
    : scopedPreviewModel;
  const hasInlineReferences = inlineReferenceIds.length > 0;
  const requiredInlineReferenceIds = inlineReferenceIds.filter(
    (referenceId) =>
      annotationHydrationState === "running" ||
      relatedContentIds.includes(referenceId),
  );
  const unresolvedInlineReferenceIds = requiredInlineReferenceIds.filter(
    (referenceId) =>
      resolveEntityFromCache(contentEntitiesById, referenceId) == null,
  );
  const shouldWaitForReferencedContent =
    hasInlineReferences &&
    unresolvedInlineReferenceIds.length > 0 &&
    (annotationHydrationState === "idle" ||
      annotationHydrationState === "running" ||
      annotationHydrationState === "partial-error");
  const annotationReferenceResolutionState = shouldWaitForReferencedContent
    ? "loading"
    : "settled";
  const baseEditorId = editorId ?? `search-annotation-${annotationEntity.id}`;
  const editorDisplayContent =
    editable === true
      ? annotationEntity.content
      : renderMarkdownBlockquotesInReadOnlyContent(annotationEntity.content);
  // Keys the live editor, which only editing builds. Loading references do
  // not build a new one: it follows them in place through
  // `referenceResolutionState` and the content cache.
  const editorLifecycleKey = editable
    ? `${annotationEntity.id}|editing`
    : `${annotationEntity.id}|${annotationEntity.updated_at ?? ""}`;
  // Effect: updates this card's virtual height when fetched references fill its note preview.
  useLayoutEffect(() => {
    if (hasInlineReferences && !shouldWaitForReferencedContent)
      onLayoutChange?.();
  }, [
    hasInlineReferences,
    onLayoutChange,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- new references change the height of the note
    references,
    shouldWaitForReferencedContent,
  ]);
  const logicInputs1: ConstructorParameters<
    typeof AnnotationContentLogic
  >[0]["initialInputs"] = {
    editable,
    editorLifecycleKey,
    contentReadinessKey,
    shouldWaitForReferencedContent,
    hasInlineReferences,
    onAnnotationContentReady,
    onContentReadyForShrinkMeasurement,
    onShrinkMeasurementPending,
  };
  const { logic: annotationContentLogic } = useLogic({
    LogicClass: AnnotationContentLogic,
    deps: {},
    inputs: logicInputs1,
  });
  const { setMeasureScopeElement } = annotationContentLogic;
  const content = getSafeJsonContent(editorDisplayContent);
  const renderStaticContent = (
    staticEditorId: string,
    staticContent: ReturnType<typeof getSafeJsonContent>,
  ) => (
    <MemexStaticContent
      runtime={isBrowseResult ? context : (readOnlyEditorRuntime ?? context)}
      context="notes"
      contentEntityResolver={contentEntityResolver}
      editorId={staticEditorId}
      content={staticContent}
      highlightQuery={query}
      referenceResolutionState={annotationReferenceResolutionState}
      assetUserId={readOnlyEditorRuntime != null ? currentUserId : undefined}
      currentContentEntityId={currentContentEntityId}
    />
  );
  // A note shows statically until someone edits it: the live editor costs
  // far more to mount, and cards mount on every scroll.
  const noteBody = editable ? (
    <AnnotationEditor
      key={`${baseEditorId}:${editorLifecycleKey}`}
      ref={editorRef}
      runtime={context}
      contentEntityResolver={contentEntityResolver}
      editorId={baseEditorId}
      content={content}
      onConfirm={onConfirm ?? STABLE_NOOP}
      onFocus={STABLE_NOOP}
      editable
      composerFooter={composerFooter}
      onCancel={onCancel ?? STABLE_NOOP}
      focusWhenReady={false}
      highlightQuery={query}
      referenceResolutionState={annotationReferenceResolutionState}
      assetUserId={currentUserId}
      currentContentEntityId={currentContentEntityId}
      onInitialDisplayReady={
        annotationContentLogic.handleEditorInitialDisplayReady
      }
    />
  ) : (
    renderStaticContent(baseEditorId, content)
  );
  // Folded, a long note shows each highlight and its note text cut to
  // four lines that fade out, so the note stays visible under a long
  // highlight. Unfolded shows everything.
  const shouldRenderFoldedPreview =
    !editable &&
    isPreviewCollapsed &&
    previewModel != null &&
    previewModel.shouldUseAnnotationShrinkOverlay;
  const foldedPreviewBody =
    shouldRenderFoldedPreview && previewModel.profile === "plain-text" ? (
      <div
        className={cn(
          "min-w-0",
          previewModel.hasInternallyClampedBlock &&
            FOLDED_TEXT_CLAMP_CLASS_NAME,
        )}
      >
        {noteBody}
      </div>
    ) : shouldRenderFoldedPreview ? (
      <div className="flex min-w-0 flex-col">
        {previewModel.visibleBlocks.map((block, index) => (
          <div
            key={`${baseEditorId}:preview:${index}`}
            data-annotation-preview-block={block.kind}
            className={cn(
              "min-w-0",
              block.isInternallyClamped &&
                (block.kind === "text"
                  ? FOLDED_TEXT_CLAMP_CLASS_NAME
                  : FOLDED_SELECTOR_CLAMP_CLASS_NAME),
            )}
          >
            {renderStaticContent(
              `${baseEditorId}:preview:${index}`,
              getSafeJsonContent(block.content),
            )}
          </div>
        ))}
      </div>
    ) : null;
  return (
    <>
      <div
        ref={textBodyRef}
        data-testid="annotation-preview-body"
        data-annotation-preview-profile={
          hasInlineReferences ? "with-reference" : "plain-text"
        }
        className="min-w-0"
      >
        <div
          ref={setMeasureScopeElement}
          data-annotation-editor-content="true"
          className={cn(
            "w-full min-w-0",
            editable
              ? EDITABLE_DOCUMENT_CLASS_NAME
              : READ_ONLY_DOCUMENT_CLASS_NAME,
            editable && "select-text",
          )}
          style={editable ? { WebkitTouchCallout: "default" } : undefined}
        >
          {foldedPreviewBody ?? noteBody}
        </div>
      </div>
    </>
  );
};
export const renderAnnotationResultCardContent = (
  params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
  const annotationEntity = params.entity as AnnotationEntity;
  const annotationContentReadinessKey =
    params.props.annotationContentReadinessKey ??
    getAnnotationResultContentReadinessKey({
      annotation: annotationEntity,
      referencesByContentEntityId: params.referencesByContentEntityId,
      query: params.query,
      viewMode: params.viewMode,
    });
  const annotationPreviewModel = getAnnotationPreviewModel({
    annotationContent: annotationEntity.content,
    contentEntitiesById: params.contentEntitiesById,
  });
  return {
    shrinkMode: "annotation-preview",
    annotationPreviewShrinkMetadata: annotationPreviewModel
      ? {
          isShrinkable: annotationPreviewModel.shouldUseAnnotationShrinkOverlay,
        }
      : undefined,
    children: ({
      textBodyRef,
      isPreviewCollapsed,
      onContentReadyForShrinkMeasurement,
      onShrinkMeasurementPending,
    }) => (
      <AnnotationContent
        entity={annotationEntity}
        query={params.query}
        contentEntitiesById={params.contentEntitiesById}
        referencesByContentEntityId={params.referencesByContentEntityId}
        currentUserId={params.currentUserId}
        readOnlyEditorRuntime={params.readOnlyEditorRuntime}
        contentEntityResolver={params.contentEntityResolver}
        currentContentEntityId={params.currentContentEntityId}
        annotationHydrationState={params.annotationHydrationState}
        editable={params.props.isAnnotationEditing === true}
        composerFooter={params.props.footerOverride as React.ReactNode}
        editorId={params.props.annotationEditorId as string | undefined}
        editorRef={
          params.props.annotationEditorRef as
            React.Ref<MemexEditorRef> | undefined
        }
        onConfirm={
          params.props.onAnnotationEditConfirm as
            ((options?: EditorConfirmEditOptions) => void) | undefined
        }
        onCancel={
          params.props.onAnnotationEditCancel as (() => void) | undefined
        }
        onContentReadyForShrinkMeasurement={onContentReadyForShrinkMeasurement}
        onShrinkMeasurementPending={onShrinkMeasurementPending}
        contentReadinessKey={annotationContentReadinessKey}
        onAnnotationContentReady={params.props.onAnnotationContentReady}
        textBodyRef={textBodyRef}
        isPreviewCollapsed={isPreviewCollapsed}
        previewModel={annotationPreviewModel}
      />
    ),
  };
};
