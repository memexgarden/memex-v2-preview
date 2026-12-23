import { ResultCardFrameChildren } from "./result-card-frame-children";
import { QuotedTweetExpansionContext } from "./utils/top-level-helpers";
import { isResultCardSelectionViewActive } from "./selection-mode";
import { ResultCardFrame } from "@/features/search/ui/result-cards/result-card-frame";
import { type DragEvent, type MouseEvent, type PointerEvent } from "react";
import { cn } from "@/features/core/ui/coss/lib/utils";

import type { ResultCardFrameViewProps } from "./result-card-frame-view-props";

export const ResultCardFrameView = ({
  logic,
  shouldRenderCardLink,
  handleCardFrameRef,
  cardAccessibleName,
  entity,
  viewMode,
  index,
  isCardExpanded,
  shouldUseFixedCollapsedHeight,
  effectiveFixedCollapsedHeight,
  isCardDraggable,
  shouldEnableLongPressActionMenu,
  isSelected,
  isCardSaving,
  showSelectionBorder,
  isShrinkable,
  hasFocusedResult,
  isExpansionInteractive,
  isCompact,
  hasMedia,
  shouldOverlayMetadataFooter,
  isTouchDevice,
  state,
  maxExpandedHeight,
  isEditingAnnotation,
  frameless,
  uploadState,
  effectiveDisableActions,
  shouldDisablePdfReferenceActions,
  isObsidianHostedSurface,
  getTransferInput,
  disableClickToExpand,
  selectionMode,
  shouldOpenDashboardActionSheetOnCardClick,
  selectionActionContentId,
  onClick,
  resultActions,
  shouldEnableDoubleClick,
  onDoubleClick,
  handleResultCardPointerEnter,
  handleResultCardPointerLeave,
  handleResultCardMouseEnter,
  selectOnlyInteractions,
  cardFrameStyle,
  getLinkUrl,
  annotationAuthorHeader,
  contentHeader,
  shouldRenderDatePillInMetadataFooterForList,
  savingStatusPill,
  datePill,
  shouldShowListSelectionShortcut,
  shouldShowFooterSelectionShortcut,
  selectionShortcutProps,
  resolvedShrinkMode,
  shouldRenderMediaBeforeChildren,
  alignContentToStart,
  shouldAnchorMediaToBottom,
  shouldUseSocialMediaTopSpacing,
  wrapListContentColumn,
  preserveTagsWhenShrunk,
  gateQuotedTweetExpansion,
  usesNestedRowMediaSlots,
  tagsElement,
  media,
  expandedCollapseFooter,
  contentShrinkFooter,
  renderedChildren,
  stackedCollapsedFooter,
  shouldRenderInlineMetadataFooter,
  metadataFooter,
  stickyMetadataFooter,
  useOverlayCollapseControl,
  forceExpanded,
  shouldRenderExpandedMetadataFooter,
  expandedMetadataFooter,
  shouldShowFooterActionCluster,
  hoverControls,
  hasDashboardActionSheet,
  notesAction,
  footerNotesButton,
  footerMoreButton,
  footerSelectionButton,
  actionMenuHandle,
  resultCardListMenuItems,
  shadowRoot,
  openActionMenu,
  bgModules,
  shouldShowDefaultActionCluster,
  isMultiSelected,
  resultTemplateContentType,
  currentUserId,
  tagEntitiesById,
  contentEntitiesById,
  referencesByContentEntityId,
  resultTemplateSettings,
  services,
  saveResultTemplate,
  hasFullscreenTagPicker,
  tagPickerContentId,
  shouldRenderTagPickerAsBottomSheet,
  mobileActionSheetPortalContainer,
  hasShadowRoot,
  shouldUseDashboardTouchInteractions,
  dashboardViewType,
  mobileActionSheetStyle,
  shouldUseUnsavedActionMenu,
  canShowNotesAction,
  canShowYoutubeTranscriptAction,
  canSaveForeignAnnotation,
  isForeignAnnotationSaved,
  isCopying,
  mobileCopyActionLabel,
  shouldKeepMobileSheetOpenForCopy,
  shareUrl,
  nativeOpenTarget,
  uiContext,
  notesActionIcon,
  customMobileActionItems,
  openPrimaryFromMobileSheet,
  openExternallyFromMobileSheet,
  actionTargetContentId,
  notesReferenceCacheKey,
  openYoutubeTranscript,
  onEdit,
  canonicalResultContentId,
  onDelete,
  handleCopyAction,
}: ResultCardFrameViewProps) => (
  <>
    <QuotedTweetExpansionContext.Provider value={logic}>
      <ResultCardFrame
        className={cn(
          "result-card-frame group/result-card",
          // The link takes the clicks on the card; its controls stay clickable.
          shouldRenderCardLink &&
            "*:pointer-events-none [&_:is(button,a,input,textarea,select,iframe,video,audio,[role=button],[contenteditable=true],[data-result-card-interactive=true],[data-inline-video-player=true],[data-result-card-action-menu=true],[data-result-card-tag-pill=true],[data-memex-overlay=true])]:pointer-events-auto",
        )}
        ref={handleCardFrameRef}
        role="article"
        aria-label={cardAccessibleName}
        data-content-id={entity.id}
        data-content-type={entity.type}
        data-view-mode={viewMode}
        data-index={index}
        data-result-card-expanded={isCardExpanded ? "true" : undefined}
        data-result-card-fixed-collapsed-height={
          shouldUseFixedCollapsedHeight && effectiveFixedCollapsedHeight != null
            ? effectiveFixedCollapsedHeight
            : undefined
        }
        data-result-card-can-drag={isCardDraggable ? "true" : undefined}
        data-result-card-long-press-menu={
          shouldEnableLongPressActionMenu ? "true" : undefined
        }
        data-result-card-focused={isSelected ? "true" : undefined}
        aria-busy={isCardSaving || undefined}
        $isFocused={isSelected}
        $isSelected={showSelectionBorder}
        $suppressFocusRing={isShrinkable && !isSelected}
        $suppressHoverStyle={hasFocusedResult}
        $viewMode={viewMode}
        $shouldShrink={isExpansionInteractive}
        $showShrinkOverflowIndicator={
          isCompact && (!hasMedia || shouldOverlayMetadataFooter)
        }
        $showTouchShrinkOverflowIndicator={
          isTouchDevice &&
          isCompact &&
          (!hasMedia || shouldOverlayMetadataFooter)
        }
        $isHeightBounded={shouldUseFixedCollapsedHeight}
        $shouldTransitionHeight={
          entity.type !== "annotation" || state.isCardHeightAnimating
        }
        $fixedCollapsedHeight={effectiveFixedCollapsedHeight}
        $maxExpandedHeight={maxExpandedHeight}
        $hasMedia={hasMedia}
        $isEditing={isEditingAnnotation}
        $isFrameless={frameless}
        $uploadProgress={uploadState?.progress}
        $uploadStatus={
          uploadState?.status === "processing"
            ? "uploading"
            : uploadState?.status
        }
        draggable={false}
        onPointerDownCapture={(event: PointerEvent<HTMLDivElement>) =>
          logic.handleCardPointerDownCapture(event, {
            canDrag: isCardDraggable,
          })
        }
        onMouseDownCapture={(event: MouseEvent<HTMLDivElement>) =>
          logic.handleCardPointerDownCapture(event, {
            canDrag: isCardDraggable,
          })
        }
        onMouseDown={(event: MouseEvent<HTMLDivElement>) =>
          logic.handleCardPointerDownCapture(event, {
            canDrag: isCardDraggable,
          })
        }
        onPointerDown={(event: PointerEvent<HTMLDivElement>) =>
          logic.handleCardLongPressPointerDown(event, {
            isEnabled: shouldEnableLongPressActionMenu,
          })
        }
        onPointerMove={(event: PointerEvent<HTMLDivElement>) =>
          logic.handleCardLongPressPointerMove(event)
        }
        onPointerUp={() => logic.handleCardLongPressPointerEnd()}
        onPointerCancel={() => logic.handleCardLongPressPointerEnd()}
        onDragStart={(event: DragEvent<HTMLDivElement>) =>
          logic.handleDragStart(event, {
            disableActions:
              effectiveDisableActions || shouldDisablePdfReferenceActions,
            entity,
            isObsidianHostedSurface,
            transferInput: getTransferInput(),
          })
        }
        onClick={(event: MouseEvent<HTMLDivElement>) =>
          logic.handleCardClick(event, {
            disableActions: effectiveDisableActions,
            disableClickToExpand,
            isSelectionViewActive:
              isResultCardSelectionViewActive(selectionMode),
            shouldShowDashboardActionSheet:
              shouldOpenDashboardActionSheetOnCardClick &&
              entity.type !== "chatThread",
            entityId: selectionActionContentId ?? entity.id,
            index,
            onClick,
            onToggleSelection: resultActions?.toggleSelection,
            onSelectRange: resultActions?.selectRange,
            canExpandCollapsedCard: isExpansionInteractive,
          })
        }
        onContextMenu={(event: MouseEvent<HTMLDivElement>) =>
          logic.handleCardContextMenu(event)
        }
        onDoubleClick={
          shouldEnableDoubleClick
            ? (event: MouseEvent<HTMLDivElement>) =>
                logic.handleCardDoubleClick(event, onDoubleClick)
            : undefined
        }
        onFocus={logic.handleCardFocus}
        onPointerEnter={handleResultCardPointerEnter}
        onPointerLeave={handleResultCardPointerLeave}
        onMouseEnter={handleResultCardMouseEnter}
        onMouseLeave={handleResultCardPointerLeave}
        onClickCapture={(event: MouseEvent<HTMLDivElement>) =>
          logic.handleCardFrameClickCapture(event, {
            selectOnlyInteractions,
            isSelectionViewActive:
              isResultCardSelectionViewActive(selectionMode),
            onClick,
            canExpandCollapsedCard: isExpansionInteractive,
          })
        }
        onTransitionEnd={(event) => {
          if (event.target !== event.currentTarget) {
            return;
          }
          logic.handleCardHeightTransitionEnd(event.propertyName);
        }}
        style={cardFrameStyle}
      >
        <ResultCardFrameChildren
          shouldRenderCardLink={shouldRenderCardLink}
          logic={logic}
          getLinkUrl={getLinkUrl}
          annotationAuthorHeader={annotationAuthorHeader}
          contentHeader={contentHeader}
          viewMode={viewMode}
          shouldRenderDatePillInMetadataFooterForList={
            shouldRenderDatePillInMetadataFooterForList
          }
          savingStatusPill={savingStatusPill}
          datePill={datePill}
          isCardSaving={isCardSaving}
          entity={entity}
          shouldShowListSelectionShortcut={shouldShowListSelectionShortcut}
          shouldShowFooterSelectionShortcut={shouldShowFooterSelectionShortcut}
          selectionShortcutProps={selectionShortcutProps}
          resolvedShrinkMode={resolvedShrinkMode}
          isCompact={isCompact}
          maxExpandedHeight={maxExpandedHeight}
          shouldUseFixedCollapsedHeight={shouldUseFixedCollapsedHeight}
          isExpansionInteractive={isExpansionInteractive}
          shouldRenderMediaBeforeChildren={shouldRenderMediaBeforeChildren}
          state={state}
          alignContentToStart={alignContentToStart}
          shouldAnchorMediaToBottom={shouldAnchorMediaToBottom}
          shouldUseSocialMediaTopSpacing={shouldUseSocialMediaTopSpacing}
          wrapListContentColumn={wrapListContentColumn}
          preserveTagsWhenShrunk={preserveTagsWhenShrunk}
          gateQuotedTweetExpansion={gateQuotedTweetExpansion}
          usesNestedRowMediaSlots={usesNestedRowMediaSlots}
          tagsElement={tagsElement}
          media={media}
          hasMedia={hasMedia}
          expandedCollapseFooter={expandedCollapseFooter}
          contentShrinkFooter={contentShrinkFooter}
          renderedChildren={renderedChildren}
          stackedCollapsedFooter={stackedCollapsedFooter}
          shouldRenderInlineMetadataFooter={shouldRenderInlineMetadataFooter}
          metadataFooter={metadataFooter}
          stickyMetadataFooter={stickyMetadataFooter}
          useOverlayCollapseControl={useOverlayCollapseControl}
          forceExpanded={forceExpanded}
          isShrinkable={isShrinkable}
          shouldRenderExpandedMetadataFooter={
            shouldRenderExpandedMetadataFooter
          }
          expandedMetadataFooter={expandedMetadataFooter}
          shouldShowFooterActionCluster={shouldShowFooterActionCluster}
          hoverControls={hoverControls}
          isSelected={isSelected}
          hasDashboardActionSheet={hasDashboardActionSheet}
          notesAction={notesAction}
          footerNotesButton={footerNotesButton}
          footerMoreButton={footerMoreButton}
          footerSelectionButton={footerSelectionButton}
          actionMenuHandle={actionMenuHandle}
          resultCardListMenuItems={resultCardListMenuItems}
          shadowRoot={shadowRoot}
          openActionMenu={openActionMenu}
          bgModules={bgModules}
          shouldShowDefaultActionCluster={shouldShowDefaultActionCluster}
          selectionMode={selectionMode}
          isMultiSelected={isMultiSelected}
          resultTemplateContentType={resultTemplateContentType}
          currentUserId={currentUserId}
          tagEntitiesById={tagEntitiesById}
          contentEntitiesById={contentEntitiesById}
          referencesByContentEntityId={referencesByContentEntityId}
          resultTemplateSettings={resultTemplateSettings}
          services={services}
          isObsidianHostedSurface={isObsidianHostedSurface}
          saveResultTemplate={saveResultTemplate}
          hasFullscreenTagPicker={hasFullscreenTagPicker}
          tagPickerContentId={tagPickerContentId}
          shouldRenderTagPickerAsBottomSheet={
            shouldRenderTagPickerAsBottomSheet
          }
          mobileActionSheetPortalContainer={mobileActionSheetPortalContainer}
          hasShadowRoot={hasShadowRoot}
          shouldUseDashboardTouchInteractions={
            shouldUseDashboardTouchInteractions
          }
          dashboardViewType={dashboardViewType}
          mobileActionSheetStyle={mobileActionSheetStyle}
          shouldUseUnsavedActionMenu={shouldUseUnsavedActionMenu}
          effectiveDisableActions={effectiveDisableActions}
          shouldDisablePdfReferenceActions={shouldDisablePdfReferenceActions}
          canShowNotesAction={canShowNotesAction}
          canShowYoutubeTranscriptAction={canShowYoutubeTranscriptAction}
          canSaveForeignAnnotation={canSaveForeignAnnotation}
          isForeignAnnotationSaved={isForeignAnnotationSaved}
          isCopying={isCopying}
          mobileCopyActionLabel={mobileCopyActionLabel}
          shouldKeepMobileSheetOpenForCopy={shouldKeepMobileSheetOpenForCopy}
          shareUrl={shareUrl}
          nativeOpenTarget={nativeOpenTarget}
          uiContext={uiContext}
          notesActionIcon={notesActionIcon}
          customMobileActionItems={customMobileActionItems}
          openPrimaryFromMobileSheet={openPrimaryFromMobileSheet}
          openExternallyFromMobileSheet={openExternallyFromMobileSheet}
          resultActions={resultActions}
          actionTargetContentId={actionTargetContentId}
          notesReferenceCacheKey={notesReferenceCacheKey}
          openYoutubeTranscript={openYoutubeTranscript}
          onEdit={onEdit}
          canonicalResultContentId={canonicalResultContentId}
          onDelete={onDelete}
          handleCopyAction={handleCopyAction}
          selectionActionContentId={selectionActionContentId}
          index={index}
        />
      </ResultCardFrame>
    </QuotedTweetExpansionContext.Provider>
  </>
);
