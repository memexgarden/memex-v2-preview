import { getOverlayContentTitle } from "../../utils/dashboard-overlay-meta";
import { resolveContentEntityByAnyId } from "@/features/core/utils/content-entity-cache";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import type {
  AccountMenuVariant,
  useUICapabilities,
} from "@/features/core/live/ui/ui-capabilities";
import type { getDashboardLoadBenchmark } from "@/features/core/utils/dashboard-load-benchmark";
import type { DashboardInnerProps } from "../../types";
import type { ColumnType } from "../../utils/dashboard-persisted-layout";
import { DashboardBootLogic } from "../dashboard-boot-logic";

export type DashboardBootEffectsParams = {
  kindleImport: ReturnType<typeof useUICapabilities>["kindleImport"];
  props: DashboardInnerProps;
  selectedOverlayTitleContentId: string | null | undefined;
  benchmark: ReturnType<typeof getDashboardLoadBenchmark>;
  initialColumns: ColumnType[];
  isSearchActive: boolean;
  accountMenuVariant: AccountMenuVariant | null;
};

export function useDashboardBootEffects(params: DashboardBootEffectsParams) {
  const { props, selectedOverlayTitleContentId } = params;
  const { state: bootState } = useLogic({
    LogicClass: DashboardBootLogic,
    deps: {},
    inputs: {
      props,
      userId: props.userId,
      kindleImport: params.kindleImport,
      benchmark: params.benchmark,
      initialColumns: params.initialColumns,
      isSearchActive: params.isSearchActive,
      accountMenuVariant: params.accountMenuVariant,
    },
  });
  // Resolve the title from the tracked content cache. A direct lookup miss
  // can scan and subscribe to other cache entries.
  const globalState = useLogicState(props.globalLogic);
  const selectedOverlayContentTitle =
    selectedOverlayTitleContentId == null
      ? undefined
      : getOverlayContentTitle(
          resolveContentEntityByAnyId(
            { contentEntities: globalState.contentEntities },
            selectedOverlayTitleContentId,
          ),
        );
  return {
    selectedOverlayContentTitle,
    hasInstalledExtension: bootState.hasInstalledExtension,
    hasCompletedFirstFrame: bootState.hasCompletedFirstFrame,
    kindleImportContentEntitySet: bootState.kindleImportContentEntitySet,
  };
}
