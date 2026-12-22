import { Empty } from "@/features/core/ui/coss/empty";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { ViewOptionsList } from "@/features/core/ui/components/view-options-list";
import type { ViewListItem } from "@app/common/features/views/types";
import type { TagPickerLogic } from "./tag-picker-logic";
import type { TagPickerLogicState } from "./tag-picker-logic-types";

export function TagPickerFavoriteAddPanel({
  mode,
  favoriteAddViews,
  isTouchMode,
  logic,
}: {
  mode: NonNullable<TagPickerLogicState["favoriteAddMode"]>;
  favoriteAddViews: ViewListItem[];
  isTouchMode: boolean;
  logic: TagPickerLogic;
}) {
  if (mode === "view") {
    return (
      <div
        data-feature-part={"FavoriteAddPanel"}
        className={cn("flex flex-col gap-1 p-2", undefined)}
      >
        {favoriteAddViews.length > 0 ? (
          <ViewOptionsList
            context="favoriteAdd"
            views={favoriteAddViews}
            showSearch
            searchPlacement="top"
            autoFocusSearch={!isTouchMode}
            includeAllContentOption={false}
            ariaLabel="Add views to favourites"
            onAddViewToFavorites={(view) => {
              void logic.addViewToFavoritesTop(view.id);
            }}
          />
        ) : (
          <Empty>No views found</Empty>
        )}
      </div>
    );
  }

  return null;
}
