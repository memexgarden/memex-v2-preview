import type { FC } from "react";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { LibraryExamples } from "@/features/landing-page/ui/library-examples";
import { UniversalResultCard } from "@/features/search/ui/result-cards";

const LandingLibraryExamples: FC<{ layout: "capture" | "agents" }> = ({
  layout,
}) => <LibraryExamples layout={layout} Card={LibraryCard} />;
export default LandingLibraryExamples;

function LibraryCard({
  entity,
  showTags,
}: {
  entity: ContentEntity;
  showTags: boolean;
}) {
  return (
    // The example cards have no save date, so their title rows need no trailing space.
    <div
      inert
      className="**:has-data-result-card-mobile-action-target:mr-0 **:data-node-view-wrapper:**:data-editor-id:mb-3"
    >
      <UniversalResultCard
        entity={entity}
        hideMetadataFooter={!showTags}
        viewMode="grid"
        disableActions
        suppressActionControls
        disableClickToExpand
        selectOnlyInteractions
        annotationHydrationState="success"
        collapsedTextLines={4}
      />
    </div>
  );
}
