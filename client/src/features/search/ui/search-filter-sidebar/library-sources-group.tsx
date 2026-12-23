import {
  LibraryFavouritesSourceBody,
  LibraryViewsSourceBody,
} from "./library-source-bodies";
import {
  renderLibrarySourceSection,
  type LibrarySourceRenderContext,
} from "./library-source-section";

/** The My Library group of the sidebar: the My Library and Views source sections. */
export const renderLibrarySourcesGroup = (ctx: LibrarySourceRenderContext) => {
  const { props, logic, state, derived } = ctx;
  return (
    <div data-sidebar-group={"library"}>
      {renderLibrarySourceSection(ctx, {
        source: "library",
        sectionId: "favorites",
        title: "My Library",
        isLoading: derived.isLibraryLoading,
        children: (
          <LibraryFavouritesSourceBody
            props={props}
            logic={logic}
            favouritesQuery={state.favouritesQuery}
            sourceSelectedTagIds={derived.sourceSelectedTagIds}
          />
        ),
      })}
      {renderLibrarySourceSection(ctx, {
        source: "views",
        sectionId: "views",
        title: "Views",
        isLoading: derived.isViewsLoading,
        children: (
          <LibraryViewsSourceBody
            props={props}
            logic={logic}
            state={state}
            derived={derived}
          />
        ),
      })}
    </div>
  );
};
