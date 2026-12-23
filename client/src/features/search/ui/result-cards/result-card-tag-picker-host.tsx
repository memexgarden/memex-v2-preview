import type { ResultCardLogicState } from "./logic-state";
import { SearchResultEntity } from "../search-container/logic";
import type { DashboardViewType } from "@/features/dashboard/types";
import {
  LazyResultCardTagPicker,
  LazyResultCardTagPickerOverlay,
} from "./lazy-overlays";
import { ExtUIContextType } from "@/features/core/live/ui/types";
import { getEntityShareTitle } from "./logic";
import { ResultCardShellLogic } from "./result-card-shell-logic";

export const ResultCardTagPickerHost = ({
  hasFullscreenTagPicker,
  tagPickerContentId,
  entity,
  shouldRenderTagPickerAsBottomSheet,
  mobileActionSheetPortalContainer,
  hasShadowRoot,
  logic,
  bgModules,
  shouldUseDashboardTouchInteractions,
  dashboardViewType,
  state,
}: {
  hasFullscreenTagPicker: boolean;
  tagPickerContentId: string;
  entity: SearchResultEntity;
  shouldRenderTagPickerAsBottomSheet: boolean;
  mobileActionSheetPortalContainer: ShadowRoot | HTMLElement | null;
  hasShadowRoot: boolean;
  logic: ResultCardShellLogic;
  bgModules: ExtUIContextType["bgModules"] | undefined;
  shouldUseDashboardTouchInteractions: boolean;
  dashboardViewType: DashboardViewType | undefined;
  state: ResultCardLogicState;
}) =>
  hasFullscreenTagPicker ? (
    <LazyResultCardTagPickerOverlay
      contentId={tagPickerContentId}
      title={getEntityShareTitle(entity)}
      fullscreen
      renderAsBottomSheet={shouldRenderTagPickerAsBottomSheet}
      bottomSheetPortalContainer={mobileActionSheetPortalContainer}
      portalContainer={hasShadowRoot ? "shadow-root" : "document-body"}
      onClose={() => logic.closeTagPicker()}
      errorHandling={bgModules?.errorHandling}
    />
  ) : shouldUseDashboardTouchInteractions &&
    dashboardViewType === "mobileTablet" ? (
    <LazyResultCardTagPickerOverlay
      contentId={tagPickerContentId}
      title={getEntityShareTitle(entity)}
      portalContainer={hasShadowRoot ? "shadow-root" : "document-body"}
      onClose={() => logic.closeTagPicker()}
      errorHandling={bgModules?.errorHandling}
    />
  ) : (
    <LazyResultCardTagPicker
      contentIds={[tagPickerContentId]}
      targetRef={state.resolvedTagPickerTarget}
      placement={state.resolvedTagPickerPlacement}
      onEscape={() => logic.closeTagPicker()}
      onSurfaceElementChange={logic.setTagPickerSurfaceElement}
      errorHandling={bgModules?.errorHandling}
    />
  );
