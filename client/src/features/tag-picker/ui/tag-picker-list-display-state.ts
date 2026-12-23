import type { ExtUIContextType } from "@/features/core/live/ui/types";

type GlobalLogicState = ExtUIContextType["globalLogic"]["state"];

export function getTagListStyle({
  includeBottomSafeArea,
  edgeToEdgeList,
  fullscreenFooterInset,
  noPopout,
}: {
  includeBottomSafeArea: boolean;
  edgeToEdgeList: boolean | undefined;
  fullscreenFooterInset: string | undefined;
  noPopout: boolean | undefined;
}) {
  return {
    "--memex-tag-picker-bottom-safe-area": includeBottomSafeArea
      ? "env(safe-area-inset-bottom, 0px)"
      : "0px",
    ...(edgeToEdgeList !== true &&
    (includeBottomSafeArea || fullscreenFooterInset)
      ? {
          paddingBottom: `calc(var(--spacing) * ${noPopout ? 6 : 0} + var(--memex-tag-picker-bottom-safe-area) + ${fullscreenFooterInset ?? "0px"})`,
        }
      : {}),
  };
}

export function getAutoTaggingStatus({
  autoTaggingRulesById,
  contentIds,
  contentProcessingByEntityId,
}: {
  autoTaggingRulesById:
    | ExtUIContextType["globalLogic"]["plugins"]["autoTagging"]["state"]["rulesById"]
    | undefined;
  contentIds: string[] | undefined;
  contentProcessingByEntityId: GlobalLogicState["contentProcessingByEntityId"];
}) {
  const hasActiveLibraryAutoTaggingRules = Object.values(
    autoTaggingRulesById ?? {},
  ).some((rule) => rule.enabled);
  const isAutoTagging =
    hasActiveLibraryAutoTaggingRules &&
    contentIds?.some((contentId) => {
      const processing = contentProcessingByEntityId[contentId];
      return (
        processing?.overallStatus !== "failed" &&
        (processing?.autoTaggingStatus === "pending" ||
          processing?.autoTaggingStatus === "running")
      );
    });
  const hasAutoTaggingFailure =
    hasActiveLibraryAutoTaggingRules &&
    contentIds?.some(
      (contentId) =>
        contentProcessingByEntityId[contentId]?.autoTaggingStatus === "failed",
    );
  return { isAutoTagging, hasAutoTaggingFailure };
}
