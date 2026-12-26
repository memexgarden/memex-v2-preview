import type { ResultCardShrinkMode } from "./result-card-types";
import {
  getListRowTextInsetPx,
  getPrecalculatedTextBodyShrink,
} from "./utils/text-body-layout";
import type { ResultCardLogicDependencies } from "./logic-state";
import {
  SHRUNK_TEXT_LINES_WITH_MEDIA,
  SHRUNK_TEXT_LINES_WITHOUT_MEDIA,
} from "./constants";
import { flushSync } from "react-dom";
import { useLogic } from "@/features/core/logic/use-logic";
import { useObsidianCapabilities } from "@/features/core/live/ui/ui-capabilities";
import { ResultCardShellLogic } from "./result-card-shell-logic";
import { shouldForceMobileActionSheetForCurrentWindow } from "./utils/mobile-open";
import type { resolveResultCardContentProps } from "./result-card-content-props";

export const useResultCardShellState = ({
  selectionContentId,
  entity,
  providedContext,
  passedServices,
  suppressActionControls,
  disableActions,
  isAnnotationEditing,
  media,
  fixedCollapsedHeight,
  shrinkMode,
  collapsedTextLines,
  precalculatedShrinkable,
  pretextTextBody,
  gateQuotedTweetExpansion,
  widthMeasurementKey,
  viewMode,
  passedDeviceInfo,
  observedState,
  passedHasShadowRoot,
  shadowRoot,
  dashboardViewType,
  passedContentEntitiesById,
  addContentEntitiesToCache,
  shrinkMeasurementKey,
  bgModules,
  disableExpandControls,
  forceExpanded,
  resultActions,
  index,
  isSelected,
  emitEvent,
}: ReturnType<typeof resolveResultCardContentProps>) => {
  const { isObsidianHostedDashboard } = useObsidianCapabilities();
  const selectionActionContentId = selectionContentId ?? entity.id;
  const context = providedContext;
  const services = passedServices ?? context?.services;
  const effectiveDisableActions =
    suppressActionControls ||
    (disableActions &&
      (entity.type !== "annotation" || isAnnotationEditing === true));
  const hasMedia = media != null;
  const resolvedShrinkMode: ResultCardShrinkMode =
    fixedCollapsedHeight != null ? "fixed-card" : shrinkMode;
  const resolvedCollapsedTextLines =
    collapsedTextLines ??
    (hasMedia ? SHRUNK_TEXT_LINES_WITH_MEDIA : SHRUNK_TEXT_LINES_WITHOUT_MEDIA);
  // The shrink state that the data and the card width decide before the
  // first render; null when the card measures its DOM after mount. A card
  // without a shrink mode measures its whole text section: its content type
  // says `never-clamped` only when it renders none.
  const resolvedPrecalculatedShrinkable =
    precalculatedShrinkable ??
    (pretextTextBody == null ||
    (resolvedShrinkMode !== "text-body" &&
      (resolvedShrinkMode !== "none" ||
        pretextTextBody.kind !== "never-clamped"))
      ? null
      : gateQuotedTweetExpansion ||
        getPrecalculatedTextBodyShrink({
          textBody: pretextTextBody,
          cardWidthPx: widthMeasurementKey,
          collapsedLineCount: resolvedCollapsedTextLines,
          extraInsetPx:
            viewMode === "list" ? getListRowTextInsetPx(hasMedia) : 0,
        }));
  const deviceInfo = passedDeviceInfo ?? observedState.deviceInfo;
  const hasShadowRoot = passedHasShadowRoot ?? shadowRoot != null;
  const isTouchDevice = deviceInfo?.isTouchDevice === true;
  // A laptop with a touchscreen has a mouse as well, so it gets the button.
  const hasCollapseButton =
    !isTouchDevice || deviceInfo?.shouldUseHoverInteractions === true;
  const shouldForceMobileActionSheet =
    deviceInfo?.presentation === "touch" ||
    deviceInfo?.isMobilePreview === true ||
    shouldForceMobileActionSheetForCurrentWindow();
  const shouldUseDashboardTouchInteractions =
    isTouchDevice && dashboardViewType != null;
  const hasDashboardActionSheet =
    shouldForceMobileActionSheet || shouldUseDashboardTouchInteractions;
  const shouldOpenDashboardActionSheetOnCardClick =
    hasDashboardActionSheet &&
    !(
      shouldUseDashboardTouchInteractions &&
      deviceInfo?.shouldUseHoverInteractions === true &&
      !shouldForceMobileActionSheet
    );
  const shouldRenderTagPickerAsBottomSheet =
    shouldForceMobileActionSheet ||
    (shouldUseDashboardTouchInteractions &&
      dashboardViewType === "mobilePhone");
  const usesTouchTagPickerOverlay =
    shouldRenderTagPickerAsBottomSheet ||
    (shouldUseDashboardTouchInteractions &&
      dashboardViewType === "mobileTablet");
  const rawContentEntitiesById =
    passedContentEntitiesById ?? observedState.contentEntities;
  const deps: ResultCardLogicDependencies = {
    entity,
    media,
    rawContentEntitiesById,
    addContentEntitiesToCache,
    precalculatedShrinkable: resolvedPrecalculatedShrinkable,
    initialShrinkMeasurement: {
      shrinkMode: resolvedShrinkMode,
      measurementKey: shrinkMeasurementKey,
      hasNestedMediaExpansion: gateQuotedTweetExpansion,
    },
    clipboardService: services?.clipboard,
    runtimeConfig: services?.runtimeConfig,
    chatgptComposer: bgModules?.chatgptComposer,
    disableExpandControls,
    gateQuotedTweetExpansion,
    forceExpanded,
    resultActions,
    index,
    selectionActionContentId,
    effectiveDisableActions,
    isSelected,
    usesTouchOverlays: hasDashboardActionSheet || usesTouchTagPickerOverlay,
    errorHandling: bgModules?.errorHandling,
    showComposerError: (message) =>
      emitEvent?.({
        type: "showError",
        errorCategory: "red",
        message,
      }),
    flushSync,
  };
  const logicInputs2: ConstructorParameters<
    typeof ResultCardShellLogic
  >[0]["initialInputs"] = deps;
  const { logic, state } = useLogic({
    LogicClass: ResultCardShellLogic,
    deps: {},
    inputs: logicInputs2,
  });
  const {
    setActionMenuTriggerElement,
    actionMenuHandle,
    armActionMenu,
    openActionMenu,
    handleActionMenuTriggerClick,
  } = logic;
  const { hoverControls } = logic.plugins;
  return {
    isObsidianHostedDashboard,
    selectionActionContentId,
    context,
    services,
    effectiveDisableActions,
    hasMedia,
    resolvedShrinkMode,
    resolvedCollapsedTextLines,
    resolvedPrecalculatedShrinkable,
    deviceInfo,
    hasShadowRoot,
    isTouchDevice,
    hasCollapseButton,
    shouldForceMobileActionSheet,
    shouldUseDashboardTouchInteractions,
    hasDashboardActionSheet,
    shouldOpenDashboardActionSheetOnCardClick,
    shouldRenderTagPickerAsBottomSheet,
    rawContentEntitiesById,
    logic,
    state,
    setActionMenuTriggerElement,
    actionMenuHandle,
    armActionMenu,
    openActionMenu,
    handleActionMenuTriggerClick,
    hoverControls,
  };
};
