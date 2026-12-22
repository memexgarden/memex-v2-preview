import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { isPersistedContentEntityType } from "@app/common/features/page-interactions/content-entity-types";
import { getCanonicalContentEntityId } from "@/ui-scripts/content-entity-cache";
import type { NotesSidebarSection } from "../types";

/** What the notes list offers for its content, whatever section shows. */
export function getNotesListSectionScope(params: {
  canNavigateBack: boolean | undefined;
  displayContext: string | undefined;
  usesSidebarHeader: boolean;
  resolvedContentEntity: ContentEntity | undefined;
  canUseNamedEntityIndexing: boolean;
  hasAuthSession: boolean | null | undefined;
}) {
  const { resolvedContentEntity } = params;
  const globalContentEntityId = getCanonicalContentEntityId(
    resolvedContentEntity,
  );
  const shareContentType = isPersistedContentEntityType(
    resolvedContentEntity?.type,
  )
    ? resolvedContentEntity.type
    : undefined;
  const isMainList =
    (!params.usesSidebarHeader || !params.canNavigateBack) &&
    params.hasAuthSession === true &&
    resolvedContentEntity?.type !== "annotation";
  return {
    globalContentEntityId,
    shareContentType,
    shouldShowNamedEntitiesOption:
      params.canUseNamedEntityIndexing && isMainList,
    canShareNotes:
      isMainList &&
      params.displayContext === "sidebar" &&
      shareContentType != null &&
      globalContentEntityId != null,
  };
}

/** The entities section shows only while the list offers it. */
export function isNamedEntitiesSectionShown(params: {
  shouldShowNamedEntitiesOption: boolean;
  selectedSidebarSection: NotesSidebarSection;
}): boolean {
  return (
    params.shouldShowNamedEntitiesOption &&
    params.selectedSidebarSection === "namedEntities"
  );
}
