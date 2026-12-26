import { SearchComponent } from "@/features/search/ui/search-container";
import { OpenSearchResultSurfaceContext } from "@/features/search/ui/search-container/types";
import { AppContentViewerPage } from "@/features/app-runtime/ui/content-viewer-page";
import { SharedViewWelcome } from "@/features/views/ui/shared-view-welcome";
import {
  SharedResourcePage,
  type SharedResourcePageProps,
} from "@/features/sharing/ui/shared-resource-page";

const SharedResultSurface: SharedResourcePageProps["SharedResultSurface"] = ({
  children,
}) => {
  return (
    <OpenSearchResultSurfaceContext.Provider
      value={{ displayContext: "dashboard", isSharedPage: true }}
    >
      {children}
    </OpenSearchResultSurfaceContext.Provider>
  );
};

export default function SharedResourcePageRoute(
  props: Pick<
    SharedResourcePageProps,
    "Dashboard" | "sharedResourceId" | "token" | "optimisticVisitedLink"
  >,
) {
  return (
    <SharedResourcePage
      {...props}
      SearchComponent={SearchComponent}
      ContentViewerPage={AppContentViewerPage}
      SharedViewWelcome={SharedViewWelcome}
      SharedResultSurface={SharedResultSurface}
    />
  );
}
