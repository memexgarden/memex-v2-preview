import type {
  ComponentType,
  ReactNode,
} from "@/features/core/logic/react-types";
import type { YoutubeFeedResolverServiceInterface } from "../services/types";
import type { ToolWebPlatform } from "../types";

/** What the route supplies from outside this feature. */
export interface ToolPageDependencies {
  loadWebPlatform: () => Promise<ToolWebPlatform>;
  importPdfUrl: (params: {
    url: string;
    pageInteractions: ToolWebPlatform["bgModules"]["pageInteractions"];
    expectedUserId?: string;
  }) => Promise<{ libraryEntryId: string }>;
  youtubeFeedResolver: YoutubeFeedResolverServiceInterface;
  KindleClippingsTool: ComponentType;
  /** Covers the page while the PDF tool opens the link in its address. */
  pdfLoadingScreen: ReactNode;
}
