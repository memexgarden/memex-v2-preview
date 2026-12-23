import { Badge } from "@/features/core/ui/coss/badge";
import { cn } from "@/features/core/ui/coss/lib/utils";
import type { TagPickerLogic } from "./tag-picker-logic";

export function TagPickerDragPreview({ logic }: { logic: TagPickerLogic }) {
  const {
    setDragPreviewElement,
    setDragPreviewTitleElement,
    setDragPreviewHintElement,
  } = logic;

  return (
    <div
      ref={setDragPreviewElement}
      data-feature-part={"DragPreviewContainer"}
      className={cn(
        "fixed -top-250 -left-250 hidden items-center pointer-events-none z-10000",
        undefined,
      )}
    >
      <Badge
        data-feature-part={"DragPreview"}
        className="flex items-center ml-6"
      >
        <span
          ref={setDragPreviewTitleElement}
          data-feature-part={"DragPreviewTitle"}
          className="max-w-12.5 whitespace-nowrap overflow-hidden text-ellipsis"
        />
        <span
          ref={setDragPreviewHintElement}
          data-feature-part={"DragPreviewHint"}
          className="whitespace-nowrap"
        >
          <span
            data-feature-part={"CopyHint"}
            className="ml-2 whitespace-nowrap"
          >
            +shift to duplicate
          </span>
        </span>
      </Badge>
    </div>
  );
}
