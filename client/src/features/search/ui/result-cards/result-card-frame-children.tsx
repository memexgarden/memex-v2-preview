import { ResultCardHeightStabilizedBody } from "./result-card-body-content";
import { ResultCardExpandedCollapseFooter } from "./result-card-collapse-footers";
import { ResultCardFooterActionCluster } from "./result-card-footer-action-cluster";
import { ResultCardTagPickerHost } from "./result-card-tag-picker-host";
import { ResultCardMobileActionSheetHost } from "./result-card-mobile-action-sheet-host";
import type { ResultCardFrameViewProps } from "./result-card-frame-view-props";
import {
  LazyResultCardActionMenu,
  LazyResultCardTemplateEditor,
} from "./lazy-overlays";
import {
  ResultCardDefaultActionCluster,
  ResultCardListSelectionShortcut,
} from "./selection-mode";
import { type MouseEvent, type PointerEvent } from "react";
import { cn } from "@/features/core/ui/coss/lib/utils";

export const ResultCardFrameChildren = ({
  shouldRenderCardLink,
  logic,
  getLinkUrl,
  annotationAuthorHeader,
  contentHeader,
  viewMode,
  shouldRenderDatePillInMetadataFooterForList,
  savingStatusPill,
  datePill,
  isCardSaving,
  entity,
  shouldShowListSelectionShortcut,
  shouldShowFooterSelectionShortcut,
  selectionShortcutProps,
  resolvedShrinkMode,
  isCompact,
  maxExpandedHeight,
  shouldUseFixedCollapsedHeight,
  isExpansionInteractive,
  shouldRenderMediaBeforeChildren,
  state,
  alignContentToStart,
  shouldAnchorMediaToBottom,
  shouldUseSocialMediaTopSpacing,
  wrapListContentColumn,
  preserveTagsWhenShrunk,
  gateQuotedTweetExpansion,
  usesNestedRowMediaSlots,
  tagsElement,
  media,
  hasMedia,
  expandedCollapseFooter,
  contentShrinkFooter,
  renderedChildren,
  stackedCollapsedFooter,
  shouldRenderInlineMetadataFooter,
  metadataFooter,
  stickyMetadataFooter,
  useOverlayCollapseControl,
  forceExpanded,
  isShrinkable,
  shouldRenderExpandedMetadataFooter,
  expandedMetadataFooter,
  shouldShowFooterActionCluster,
  hoverControls,
  isSelected,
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
  selectionMode,
  isMultiSelected,
  resultTemplateContentType,
  currentUserId,
  tagEntitiesById,
  contentEntitiesById,
  referencesByContentEntityId,
  resultTemplateSettings,
  services,
  isObsidianHostedSurface,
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
  effectiveDisableActions,
  shouldDisablePdfReferenceActions,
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
  resultActions,
  actionTargetContentId,
  notesReferenceCacheKey,
  openYoutubeTranscript,
  onEdit,
  canonicalResultContentId,
  onDelete,
  handleCopyAction,
  selectionActionContentId,
  index,
}: Pick<
  ResultCardFrameViewProps,
  | "shouldRenderCardLink"
  | "logic"
  | "getLinkUrl"
  | "annotationAuthorHeader"
  | "contentHeader"
  | "viewMode"
  | "shouldRenderDatePillInMetadataFooterForList"
  | "savingStatusPill"
  | "datePill"
  | "isCardSaving"
  | "entity"
  | "shouldShowListSelectionShortcut"
  | "shouldShowFooterSelectionShortcut"
  | "selectionShortcutProps"
  | "resolvedShrinkMode"
  | "isCompact"
  | "maxExpandedHeight"
  | "shouldUseFixedCollapsedHeight"
  | "isExpansionInteractive"
  | "shouldRenderMediaBeforeChildren"
  | "state"
  | "alignContentToStart"
  | "shouldAnchorMediaToBottom"
  | "shouldUseSocialMediaTopSpacing"
  | "wrapListContentColumn"
  | "preserveTagsWhenShrunk"
  | "gateQuotedTweetExpansion"
  | "usesNestedRowMediaSlots"
  | "tagsElement"
  | "media"
  | "hasMedia"
  | "expandedCollapseFooter"
  | "contentShrinkFooter"
  | "renderedChildren"
  | "stackedCollapsedFooter"
  | "shouldRenderInlineMetadataFooter"
  | "metadataFooter"
  | "stickyMetadataFooter"
  | "useOverlayCollapseControl"
  | "forceExpanded"
  | "isShrinkable"
  | "shouldRenderExpandedMetadataFooter"
  | "expandedMetadataFooter"
  | "shouldShowFooterActionCluster"
  | "hoverControls"
  | "isSelected"
  | "hasDashboardActionSheet"
  | "notesAction"
  | "footerNotesButton"
  | "footerMoreButton"
  | "footerSelectionButton"
  | "actionMenuHandle"
  | "resultCardListMenuItems"
  | "shadowRoot"
  | "openActionMenu"
  | "bgModules"
  | "shouldShowDefaultActionCluster"
  | "selectionMode"
  | "isMultiSelected"
  | "resultTemplateContentType"
  | "currentUserId"
  | "tagEntitiesById"
  | "contentEntitiesById"
  | "referencesByContentEntityId"
  | "resultTemplateSettings"
  | "services"
  | "isObsidianHostedSurface"
  | "saveResultTemplate"
  | "hasFullscreenTagPicker"
  | "tagPickerContentId"
  | "shouldRenderTagPickerAsBottomSheet"
  | "mobileActionSheetPortalContainer"
  | "hasShadowRoot"
  | "shouldUseDashboardTouchInteractions"
  | "dashboardViewType"
  | "mobileActionSheetStyle"
  | "shouldUseUnsavedActionMenu"
  | "effectiveDisableActions"
  | "shouldDisablePdfReferenceActions"
  | "canShowNotesAction"
  | "canShowYoutubeTranscriptAction"
  | "canSaveForeignAnnotation"
  | "isForeignAnnotationSaved"
  | "isCopying"
  | "mobileCopyActionLabel"
  | "shouldKeepMobileSheetOpenForCopy"
  | "shareUrl"
  | "nativeOpenTarget"
  | "uiContext"
  | "notesActionIcon"
  | "customMobileActionItems"
  | "openPrimaryFromMobileSheet"
  | "openExternallyFromMobileSheet"
  | "resultActions"
  | "actionTargetContentId"
  | "notesReferenceCacheKey"
  | "openYoutubeTranscript"
  | "onEdit"
  | "canonicalResultContentId"
  | "onDelete"
  | "handleCopyAction"
  | "selectionActionContentId"
  | "index"
>) => (
  <>
    {shouldRenderCardLink ? (
      // oxlint-disable-next-line jsx-a11y/anchor-is-valid -- href is populated lazily on pointer enter/down by syncCardLinkUrl; the anchor is aria-hidden and tabIndex=-1
      <a
        data-result-card-link="true"
        aria-hidden="true"
        tabIndex={-1}
        draggable={false}
        className="absolute inset-0"
        onPointerEnter={(event: PointerEvent<HTMLAnchorElement>) =>
          logic.syncCardLinkUrl(event, getLinkUrl!)
        }
        onPointerDown={(event: PointerEvent<HTMLAnchorElement>) =>
          logic.syncCardLinkUrl(event, getLinkUrl!)
        }
      />
    ) : null}
    {annotationAuthorHeader}
    {contentHeader}
    {viewMode === "list" &&
    !shouldRenderDatePillInMetadataFooterForList &&
    (savingStatusPill ?? datePill) != null ? (
      <div
        role="presentation"
        data-result-card-interactive="true"
        onClick={(event: MouseEvent<HTMLDivElement>) => event.stopPropagation()}
        className={cn(
          "flex pointer-events-auto absolute top-3 right-3 z-10",
          // A note card shows its date on hover or when focus is within the card.
          !isCardSaving &&
            entity.type === "annotation" &&
            "invisible group-hover/result-card:visible group-focus-within/result-card:visible",
        )}
      >
        {savingStatusPill ?? datePill}
      </div>
    ) : null}
    {shouldShowListSelectionShortcut && !shouldShowFooterSelectionShortcut ? (
      <ResultCardListSelectionShortcut {...selectionShortcutProps} />
    ) : null}
    <ResultCardHeightStabilizedBody
      viewMode={viewMode}
      logic={logic}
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
      entity={entity}
      preserveTagsWhenShrunk={preserveTagsWhenShrunk}
      gateQuotedTweetExpansion={gateQuotedTweetExpansion}
      usesNestedRowMediaSlots={usesNestedRowMediaSlots}
      tagsElement={tagsElement}
      media={media}
      hasMedia={hasMedia}
      expandedCollapseFooter={expandedCollapseFooter}
      contentShrinkFooter={contentShrinkFooter}
      renderedChildren={renderedChildren}
    />
    {stackedCollapsedFooter}
    {shouldRenderInlineMetadataFooter && metadataFooter != null ? (
      <div
        className={cn(
          "pt-2 pb-1 px-1.5 w-full box-border",
          stickyMetadataFooter && "fixed z-3 bottom-0 inset-x-0",
        )}
      >
        {metadataFooter}
      </div>
    ) : null}
    {!useOverlayCollapseControl &&
      !forceExpanded &&
      state.isCardExpanded &&
      isShrinkable && (
        <ResultCardExpandedCollapseFooter
          shouldRenderExpandedMetadataFooter={
            shouldRenderExpandedMetadataFooter
          }
          logic={logic}
          expandedMetadataFooter={expandedMetadataFooter}
          viewMode={viewMode}
        />
      )}
    {shouldShowFooterActionCluster && (
      <ResultCardFooterActionCluster
        viewMode={viewMode}
        hoverControls={hoverControls}
        isSelected={isSelected}
        state={state}
        hasDashboardActionSheet={hasDashboardActionSheet}
        notesAction={notesAction}
        footerNotesButton={footerNotesButton}
        footerMoreButton={footerMoreButton}
        footerSelectionButton={footerSelectionButton}
        actionMenuHandle={actionMenuHandle}
        resultCardListMenuItems={resultCardListMenuItems}
        shadowRoot={shadowRoot}
        openActionMenu={openActionMenu}
        logic={logic}
        bgModules={bgModules}
      />
    )}
    {shouldShowDefaultActionCluster && (
      <ResultCardDefaultActionCluster
        selectionMode={selectionMode}
        isMultiSelected={isMultiSelected === true}
        isMenuOpen={state.isTagPickerOpen || state.isActionMenuOpen}
        showsOnlyWhileSelecting={hasDashboardActionSheet}
      >
        {state.isActionMenuArmed && (
          <LazyResultCardActionMenu
            handle={actionMenuHandle}
            isOpen={state.isActionMenuOpen}
            items={resultCardListMenuItems}
            anchor={state.actionMenuTriggerElement}
            shadowRoot={shadowRoot}
            onOpen={openActionMenu}
            onClose={logic.closeActionMenu}
            errorHandling={bgModules?.errorHandling}
          />
        )}
      </ResultCardDefaultActionCluster>
    )}
    {state.isTemplateEditorOpen && resultTemplateContentType != null && (
      <LazyResultCardTemplateEditor
        shadowRoot={shadowRoot}
        entity={entity}
        userId={currentUserId}
        tagEntitiesById={tagEntitiesById}
        contentEntitiesById={contentEntitiesById}
        referencesByContentEntityId={referencesByContentEntityId}
        resultTemplateSettings={resultTemplateSettings}
        runtimeConfig={services?.runtimeConfig}
        initialContentType={resultTemplateContentType}
        showEmbedOption={isObsidianHostedSurface}
        onSave={saveResultTemplate}
        onClose={logic.closeTemplateEditor}
        errorHandling={bgModules?.errorHandling}
      />
    )}
    {state.isTagPickerOpen && (
      <ResultCardTagPickerHost
        hasFullscreenTagPicker={hasFullscreenTagPicker}
        tagPickerContentId={tagPickerContentId}
        entity={entity}
        shouldRenderTagPickerAsBottomSheet={shouldRenderTagPickerAsBottomSheet}
        mobileActionSheetPortalContainer={mobileActionSheetPortalContainer}
        hasShadowRoot={hasShadowRoot}
        logic={logic}
        bgModules={bgModules}
        shouldUseDashboardTouchInteractions={
          shouldUseDashboardTouchInteractions
        }
        dashboardViewType={dashboardViewType}
        state={state}
      />
    )}
    {state.isMobileActionSheetOpen &&
      mobileActionSheetPortalContainer != null && (
        <ResultCardMobileActionSheetHost
          mobileActionSheetPortalContainer={mobileActionSheetPortalContainer}
          mobileActionSheetStyle={mobileActionSheetStyle}
          logic={logic}
          entity={entity}
          shouldUseUnsavedActionMenu={shouldUseUnsavedActionMenu}
          effectiveDisableActions={effectiveDisableActions}
          shouldDisablePdfReferenceActions={shouldDisablePdfReferenceActions}
          canShowNotesAction={canShowNotesAction}
          canShowYoutubeTranscriptAction={canShowYoutubeTranscriptAction}
          canSaveForeignAnnotation={canSaveForeignAnnotation}
          isForeignAnnotationSaved={isForeignAnnotationSaved}
          isCopying={isCopying}
          state={state}
          mobileCopyActionLabel={mobileCopyActionLabel}
          shouldKeepMobileSheetOpenForCopy={shouldKeepMobileSheetOpenForCopy}
          shareUrl={shareUrl}
          nativeOpenTarget={nativeOpenTarget}
          uiContext={uiContext}
          isMultiSelected={isMultiSelected}
          notesAction={notesAction}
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
          bgModules={bgModules}
        />
      )}
  </>
);
