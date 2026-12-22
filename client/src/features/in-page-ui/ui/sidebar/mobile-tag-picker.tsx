import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { TagPicker } from "@/features/core/live/ui/ui-capabilities";

interface MobileTagPickerProps {
  contentEntityId: ContentEntity["id"] | undefined;
  includeBottomSafeArea: boolean;
  onClose: () => void;
}

export function MobileTagPicker(props: MobileTagPickerProps) {
  const { globalLogic } = useUIContext();
  const { contentEntityId } = props;
  return (
    <TagPicker
      noPopout
      fullscreen
      hideFullscreenHeader
      fullscreenHeaderMode="rightClose"
      includeBottomSafeArea={props.includeBottomSafeArea}
      contentIds={contentEntityId ? [contentEntityId] : []}
      onEscape={props.onClose}
      onSelect={(tag) =>
        globalLogic.plugins.tags.addTagForContentEntity({
          contentId: contentEntityId as ContentEntity["id"],
          tagId: tag.id,
        })
      }
    />
  );
}
