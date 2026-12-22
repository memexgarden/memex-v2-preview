import { Component, type ReactNode } from "react";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import {
  getUIFrontendRuntime,
  UIFrontendAppProvider,
} from "@/features/core/live/ui/frontend-app-runtime";
import { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-global-ui-logic";
import { createGlobalUIPluginFactories } from "@/features/app-runtime/ui/create-global-ui-plugin-factories";
import { createPageHelperBackground } from "./create-page-helper-background";
import { createPageHelperUICapabilities } from "@/features/app-runtime/ui/page-helper-ui-capabilities";
import { fullScreenOverlayRegistry } from "@/features/app-runtime/ui/full-screen-overlay-registry";
import { LazyTagPicker } from "@/features/tag-picker/ui/lazy-picker";
import {
  type Mount,
  mountComponent,
} from "@/features/in-page-ui/ui/shadow-dom-container";
import {
  InPageUiRoot,
  type LinkedInPostTagPickerBridgeComponent,
} from "@/features/in-page-ui/ui/root";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { setupContentScriptServicesWithLazySiteLogic } from "@/features/core/live/services/content-script/lazy-site-services";

import type { ErrorHandlingServiceInterface } from "@/features/error-handling/services/types";
import type { MobilePageHelperSidebarOpener } from "@/features/in-page-ui/ui/page-helper/types";
import type { RpcTransport } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import type { MobilePageHelperHost } from "./bridge";

export interface MountedPageTools {
  globalLogic: ContentScriptGlobalUILogic;
  cleanup(): Promise<void>;
}

interface PageToolsOptions {
  transport: RpcTransport;
  errorHandling: ErrorHandlingServiceInterface;
  pageHelperHost: MobilePageHelperHost;
  baseUrl: string;
  tabId: number;
  renderMode: "mobile-browser" | "viewer-frame";
  sidebar?: MobilePageHelperSidebarOpener;
  inlineIcons?: Record<string, string>;
  linkedInBridge?: LinkedInPostTagPickerBridgeComponent;
  createMount(): Mount;
  removeMount(mount: Mount): void;
  isCurrent(): boolean;
  onMount(tools: MountedPageTools): void;
  unmountContentScript(): void;
}

class PageToolsErrorBoundary extends Component<
  {
    children: ReactNode;
    onRuntimeError: (error: unknown) => void;
  },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(error: unknown): void {
    this.props.onRuntimeError(error);
  }

  render(): ReactNode {
    return this.state.hasError ? null : this.props.children;
  }
}

/** Only the scoped page tools run alongside a website's scripts. The host
 * owns the sidebar and the transport, including its scope and lifetime. */
export async function mountPageHelperTools(
  options: PageToolsOptions,
): Promise<void> {
  const mockChrome = setupMockChrome({
    tabId: options.tabId,
    baseUrl: options.baseUrl,
  });
  globalThis.chrome = mockChrome;
  const bgModules = createPageHelperBackground({
    transport: options.transport,
    errorHandling: options.errorHandling,
    window,
  });
  const services = setupContentScriptServicesWithLazySiteLogic({
    window,
    webExtAPIs: mockChrome,
    document,
    bgModules,
    runtimeConfig: createAppRuntimeConfig(),
    inlineIcons: options.inlineIcons,
  });
  await services.siteLogics.initialize();
  await services.icons.initialize();
  if (!options.isCurrent()) {
    await services.siteLogics.cleanup();
    return;
  }
  // Without UI capabilities, shared highlights show static avatars instead
  // of profile cards, which need the user's account.
  const globalLogic = new ContentScriptGlobalUILogic({
    services,
    bgModules,
    rpcTransport: options.transport,
    createPluginFactories: createGlobalUIPluginFactories,
    pageHelperMode: true,
    initialInputs: {
      unmountContentScript: options.unmountContentScript,
    },
  });
  services.youtubeShorts.attachEvents(globalLogic.events);
  const mount = options.createMount();
  globalLogic.attachShadowRoot(mount.shadow);
  const reportRuntimeError = (error: unknown) =>
    options.errorHandling.captureError(error, {
      context: `${options.renderMode}:page-tools-render`,
      errorClass: "red",
    });
  const root = mountComponent(
    mount,
    <PageToolsErrorBoundary onRuntimeError={reportRuntimeError}>
      <UIFrontendAppProvider context={{ services, bgModules }}>
        <InPageUiRoot
          events={globalLogic.events}
          globalLogic={globalLogic}
          bgModules={bgModules}
          services={services}
          uiCapabilities={createPageHelperUICapabilities({
            fullScreenOverlayRegistry,
            TagPicker: LazyTagPicker,
          })}
          shadowRoot={mount.shadow}
          renderMode={options.renderMode}
          renderLinkedInPostTagPickerBridge={options.linkedInBridge}
          mobilePageHelper={options.sidebar}
        />
      </UIFrontendAppProvider>
    </PageToolsErrorBoundary>,
    getUIFrontendRuntime({ services, bgModules }).app,
  );
  let detachBridge: (() => void) | undefined;
  // Highlights pushed before the page finished loading anchor again on load.
  const rerenderHighlightsAfterLoad = () =>
    globalLogic.events.emitDetached({ type: "rerenderHighlights" });
  let cleanupPromise: Promise<void> | null = null;
  const pageTools = {
    globalLogic,
    cleanup: () => {
      if (cleanupPromise) {
        return cleanupPromise;
      }
      cleanupPromise = (async () => {
        try {
          window.removeEventListener("load", rerenderHighlightsAfterLoad);
          detachBridge?.();
          try {
            root.unmount();
          } finally {
            try {
              await Promise.all([
                services.siteLogics.cleanup(),
                services.keyboardShortcuts.cleanup(),
              ]);
            } finally {
              await globalLogic.cleanup();
            }
          }
        } finally {
          options.removeMount(mount);
        }
      })();
      return cleanupPromise;
    },
  };
  options.onMount(pageTools);
  try {
    await globalLogic.initialize();
    if (cleanupPromise) {
      return;
    }
    detachBridge = options.pageHelperHost.attachPageTools({ globalLogic });
  } catch (error) {
    try {
      await pageTools.cleanup();
    } catch (cleanupError) {
      if (cleanupError !== error) {
        throw new AggregateError(
          [error, cleanupError],
          "Failed to start and clean up page tools",
          { cause: error },
        );
      }
    }
    throw error;
  }
  if (document.readyState !== "complete") {
    window.addEventListener("load", rerenderHighlightsAfterLoad, {
      once: true,
    });
  }
}
