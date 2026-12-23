import { HighlightExportMediaService } from "@/features/highlight-animator/services/highlight-export-media-service";
import { HighlightProxyService } from "@/features/highlight-animator/services/highlight-proxy-service";
import type {
  HighlightExportMediaServiceInterface,
  HighlightProxyServiceInterface,
} from "@/features/highlight-animator/services/types";

export const createHighlightAnimatorServices = (): {
  proxy: HighlightProxyServiceInterface;
  exportMedia: HighlightExportMediaServiceInterface;
} => ({
  proxy: new HighlightProxyService({
    // The browser refuses a fetch that is called on another object.
    fetch: globalThis.fetch.bind(globalThis),
  }),
  exportMedia: new HighlightExportMediaService(),
});
