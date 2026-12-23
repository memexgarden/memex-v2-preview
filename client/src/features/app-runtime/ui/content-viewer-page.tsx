import {
  ContentViewerPage,
  type ViewerPageProps,
} from "@/features/content-viewer/ui/page";
import { MobileSidebarPageBridge } from "@/features/mobile-sidebar-page/utils/page-bridge/mobile-sidebar-page-bridge";
import {
  addLoadedPageItems,
  createPageScope,
  getPageIdentity,
  isEntityOfPage,
} from "@/features/mobile-sidebar-page/utils/page-bridge/page-scope";
import type { PageBridgeRuntime } from "@/features/mobile-sidebar-page/types";

const pageBridgeRuntime: PageBridgeRuntime = {
  createBridge: (deps) => new MobileSidebarPageBridge(deps),
  createPageScope,
  addLoadedPageItems,
  getPageIdentity,
  isEntityOfPage,
};

export const AppContentViewerPage = (
  props: Omit<ViewerPageProps, "pageBridgeRuntime">,
) => <ContentViewerPage {...props} pageBridgeRuntime={pageBridgeRuntime} />;
