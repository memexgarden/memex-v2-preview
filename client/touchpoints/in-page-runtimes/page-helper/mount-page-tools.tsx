import { Effect, Result } from "effect";
import { Component, type ReactNode } from "react";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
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
import { createPageStateAccountReader } from "@/features/core/utils/save-account";
import { setupContentScriptServicesWithLazySiteLogic } from "@/features/core/live/services/content-script/lazy-site-services";

import type { ErrorHandlingServiceInterface } from "@/features/error-handling/services/types";
import type { MobilePageHelperSidebarOpener } from "@/features/in-page-ui/ui/page-helper/types";
import type { RpcTransport } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import type { MobilePageHelperHost } from "./bridge";

interface MountedPageTools {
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

const tryAsync = <A,>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });
const trySync = <A,>(run: () => A) =>
  Effect.try({ try: run, catch: (error) => error });

function setupPageTools(options: PageToolsOptions) {
  const mockChrome = setupMockChrome({
    tabId: options.tabId,
    baseUrl: options.baseUrl,
    // A website's content policy can block files of the Memex origin.
    resolveRuntimeUrl: (path) => options.inlineIcons?.[path] ?? null,
  });
  globalThis.chrome = mockChrome;
  const bgModules = createPageHelperBackground({
    transport: options.transport,
    errorHandling: options.errorHandling,
    window,
  });
  // The site scripts start before the page state exists.
  const pageState: {
    globalLogic?: ContentScriptGlobalUILogic;
    errorListener?: AbortSignal;
  } = {};
  const attachSiteEvents = () => {
    const { globalLogic, errorListener } = pageState;
    if (!globalLogic) return;
    const { events } = globalLogic;
    services.facebook.attachEvents(events);
    services.youtubeShorts.attachEvents(events);
    services.tiktok?.attachEvents(events);
    services.linkedin?.attachEvents(events);
    services.xVideoSummary?.attachEvents(events, {
      getUserId: () => globalLogic.state.user?.id,
      getHighlightColor: () =>
        globalLogic.plugins.settings.state.settings?.highlightColors
          ?.localConfig?.defaultColor,
      cacheEntities: (entities) =>
        globalLogic.addContentEntitiesToCache(entities),
    });
    if (errorListener)
      services.xVideoSummary?.onErrorListenerReady(errorListener);
  };
  const services = setupContentScriptServicesWithLazySiteLogic(
    {
      window,
      webExtAPIs: mockChrome,
      document,
      bgModules,
      runtimeConfig: createAppRuntimeConfig(),
      inlineIcons: options.inlineIcons,
      readSaveAccount: createPageStateAccountReader(
        () => pageState.globalLogic?.state.user,
      ),
    },
    attachSiteEvents,
  );
  return { bgModules, services, pageState, attachSiteEvents };
}

function mountPageTools(
  options: PageToolsOptions,
  {
    bgModules,
    services,
    pageState,
    attachSiteEvents,
  }: ReturnType<typeof setupPageTools>,
) {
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
  pageState.globalLogic = globalLogic;
  attachSiteEvents();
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
          onErrorListenerReady={(signal) => {
            pageState.errorListener = signal;
            services.xVideoSummary?.onErrorListenerReady(signal);
          }}
        />
      </UIFrontendAppProvider>
    </PageToolsErrorBoundary>,
    getUIFrontendRuntime({ services, bgModules }).app,
  );
  return { globalLogic, mount, root };
}

/** A failed step does not keep the later steps from their cleanup. */
function stopInOrder(steps: (() => unknown)[]): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const results = yield* Effect.forEach(steps, (step) =>
      Effect.result(tryAsync(async () => step())),
    );
    const errors = results
      .filter(Result.isFailure)
      .map((result) => result.failure);
    if (errors.length === 1) return yield* Effect.fail(errors[0]);
    if (errors.length > 1) {
      return yield* Effect.fail(
        new AggregateError(errors, "Failed to stop the page tools"),
      );
    }
  });
}

function startPageTools(
  options: PageToolsOptions,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const setup = yield* trySync(() => setupPageTools(options));
    const { services } = setup;
    yield* tryAsync(() => services.siteLogics.initialize());
    yield* tryAsync(() => services.icons.initialize());
    if (!options.isCurrent()) {
      yield* tryAsync(() => services.siteLogics.cleanup());
      return;
    }
    const { globalLogic, mount, root } = yield* trySync(() =>
      mountPageTools(options, setup),
    );
    let detachBridge: (() => void) | undefined;
    // Highlights pushed before the page finished loading anchor again on load.
    const rerenderHighlightsAfterLoad = () =>
      globalLogic.events.emitDetached({ type: "rerenderHighlights" });
    let cleanupPromise: Promise<void> | undefined;
    const cleanup = () =>
      (cleanupPromise ??= runBoundaryEffect(
        stopInOrder([
          () => {
            window.removeEventListener("load", rerenderHighlightsAfterLoad);
            detachBridge?.();
          },
          () => root.unmount(),
          () =>
            Promise.all([
              services.siteLogics.cleanup(),
              services.keyboardShortcuts.cleanup(),
            ]),
          () => globalLogic.cleanup(),
          () => options.removeMount(mount),
        ]),
      ));
    yield* trySync(() => options.onMount({ globalLogic, cleanup }));
    yield* tryAsync(() => globalLogic.initialize()).pipe(
      Effect.andThen(
        trySync(() => {
          if (cleanupPromise) return;
          detachBridge = options.pageHelperHost.attachPageTools({
            globalLogic,
            pageHost: mount.host,
          });
        }),
      ),
      Effect.tapError((error) =>
        tryAsync(cleanup).pipe(
          Effect.mapError((cleanupError) =>
            cleanupError === error
              ? error
              : new AggregateError(
                  [error, cleanupError],
                  "Failed to start and clean up page tools",
                  { cause: error },
                ),
          ),
        ),
      ),
    );
    if (!cleanupPromise && document.readyState !== "complete") {
      window.addEventListener("load", rerenderHighlightsAfterLoad, {
        once: true,
      });
    }
  });
}

/** Only the scoped page tools run alongside a website's scripts. The host
 * owns the sidebar and the transport, including its scope and lifetime. */
export function mountPageHelperTools(options: PageToolsOptions): Promise<void> {
  return runBoundaryEffect(startPageTools(options));
}
