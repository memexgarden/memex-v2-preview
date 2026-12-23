import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import { createPublicFrontendApp } from "./create-public-frontend-app";
import { BackgroundSentryErrorHandlingService } from "@/features/error-handling/services/background-sentry-error-handling-service";
import { hasStoredWebSessionHint } from "@/features/auth/utils/web-session-hint";
import { ClipboardService } from "@/features/ui-environment/services/clipboard-service";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { IosExportServiceInterface } from "@/features/ios-preview/types";
import { FetchIosExportService } from "../../../../touchpoints/web/website/features/ios-preview/services/fetch-ios-export-service";
import { MarketingImageLogic } from "../../../../touchpoints/web/website/features/marketing-image/logic/marketing-image-logic";
import { FetchMarketingImageService } from "../../../../touchpoints/web/website/features/marketing-image/services/fetch-marketing-image-service";

export function createPublicWebsiteRuntime(
  runtime = createPublicFrontendApp({
    runtimeConfig: createAppRuntimeConfig(),
  }),
) {
  const iosExport: IosExportServiceInterface = new FetchIosExportService(
    globalThis.fetch,
  );
  const marketingImage = new MarketingImageLogic(
    new FetchMarketingImageService(globalThis.fetch.bind(globalThis)),
  );
  const logger = new ConsoleLoggerService({ minLevel: "debug" });
  const services: Pick<
    ExtUIContextType["services"],
    "clipboard" | "runtimeConfig" | "logger"
  > = {
    clipboard: new ClipboardService({
      clipboard:
        typeof navigator === "undefined" ? undefined : navigator.clipboard,
      document: typeof document === "undefined" ? undefined : document,
      createClipboardItem:
        typeof ClipboardItem === "undefined"
          ? undefined
          : (data) => new ClipboardItem(data),
    }),
    logger,
    runtimeConfig: runtime.app.services
      .runtimeConfig as ExtUIContextType["services"]["runtimeConfig"],
  };
  const marketingUIContext: ExtUIContextType = {
    services: services as ExtUIContextType["services"],
    bgModules: {
      auth: {
        getCurrentAuthUser: async () => null,
      },
      imageSupport: {
        fetchImage: ({ url }) =>
          marketingImage.fetchImage({
            url,
            websiteUrl: window.location.href,
          }),
      },
    } as ExtUIContextType["bgModules"],
    events: new EventEmitter(),
    globalLogic: {} as ExtUIContextType["globalLogic"],
    globalState: {} as ExtUIContextType["globalState"],
    uiCapabilities: createAppUICapabilities(),
  };
  return {
    ...runtime,
    marketingUIContext,
    website: {
      errorHandling: new BackgroundSentryErrorHandlingService({ logger }),
      hasStoredSession: hasStoredWebSessionHint,
      iosExport,
      marketingImage,
      landingDemoWebAppOrigin:
        import.meta.env?.VITE_LANDING_DEMO_WEB_APP_ORIGIN?.trim(),
    },
  };
}
