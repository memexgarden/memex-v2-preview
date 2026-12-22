import type { HostEnvironment } from "@/features/ui-environment/host-environment";
import { MOBILE_WEBVIEW_DOCUMENT_STARTED_MESSAGE_TYPE } from "../ui/mobile-webview-bridge";

export const MOBILE_SAVED_URL_EVENT_NAME = "memex-mobile-saved-url";

export const WEB_UI_THEME_STORAGE_KEY = "memex-ext-ui-theme";

export const WEB_UI_THEME_FALLBACK_STORAGE_KEY = "ui-theme";

export const buildMobileSavedUrlSignalScript = (savedUrl: string): string => `
    globalThis.__memexMobileSavedUrl = ${JSON.stringify(savedUrl)};
    window.dispatchEvent(new CustomEvent(${JSON.stringify(MOBILE_SAVED_URL_EVENT_NAME)}, {
      detail: { savedUrl: ${JSON.stringify(savedUrl)} },
    }));
`;

export const MOBILE_WEBVIEW_LOADING_OVERLAY_ID = "memex-mobile-webview-loading";

export const buildMobileWebViewLoadingOverlayScript = (params: {
  backgroundColor: string;
}): string => `
(() => {
  const overlayId = ${JSON.stringify(MOBILE_WEBVIEW_LOADING_OVERLAY_ID)};
  const ensureOverlay = () => {
    if (document.getElementById(overlayId)) {
      return;
    }

    const overlay = document.createElement('div');
    overlay.id = overlayId;
    overlay.setAttribute('aria-hidden', 'true');
    overlay.style.cssText = [
      'position:fixed',
      'inset:0',
      'z-index:2147483647',
      'display:flex',
      'align-items:center',
      'justify-content:center',
      'background:${params.backgroundColor}',
      'pointer-events:none',
    ].join(';');

    const spinner = document.createElement('div');
    spinner.style.cssText = [
      'width:40px',
      'height:40px',
      'border-radius:999px',
      'border:4px solid ' + getComputedStyle(document.documentElement).getPropertyValue('--border'),
      'border-bottom-color:' + getComputedStyle(document.documentElement).getPropertyValue('--primary'),
      'animation:memex-mobile-loading-spin 1s linear infinite',
    ].join(';');

    const style = document.createElement('style');
    style.textContent = '@keyframes memex-mobile-loading-spin { to { transform: rotate(360deg); } }';

    overlay.appendChild(style);
    overlay.appendChild(spinner);
    (document.body || document.documentElement).appendChild(overlay);
  };

  if (document.body || document.documentElement) {
    ensureOverlay();
  } else {
    document.addEventListener('DOMContentLoaded', ensureOverlay, { once: true });
  }
})();
`;

export const buildMobileWebViewLoadingOverlayRemovalScript = (): string => `
(() => {
  const overlay = document.getElementById(${JSON.stringify(MOBILE_WEBVIEW_LOADING_OVERLAY_ID)});
  if (overlay) {
    overlay.remove();
  }
})();
true;`;

/**
 * Tells the app once per document, at document start, that this document
 * exists, so the app injects the runtime without waiting for the body. The
 * flag stops a late run in the previous document (Android injects this script
 * from `onPageStarted`) from posting for it again.
 *
 * A page restored from the back/forward cache (Back) runs no injected
 * script, and the runtime removed itself on `pagehide`. It announces itself
 * again under a new id, so the app injects the runtime again.
 */
export const buildMobileWebViewDocumentStartedScript = (): string => `
(() => {
  if (globalThis.__memexMobileDocumentStarted === true) {
    return;
  }
  globalThis.__memexMobileDocumentStarted = true;
  const bridge = globalThis.ReactNativeWebView;
  if (!bridge || typeof bridge.postMessage !== 'function') {
    return;
  }
  const postDocumentStarted = () => {
    bridge.postMessage(JSON.stringify({
      type: ${JSON.stringify(MOBILE_WEBVIEW_DOCUMENT_STARTED_MESSAGE_TYPE)},
      url: String(location.href || ''),
      documentId: [Date.now(), Math.random().toString(36).slice(2)].join('-'),
    }));
  };
  postDocumentStarted();
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      postDocumentStarted();
    }
  });
})();
`;

/**
 * The page helper's config in the website view. The website can read it, so
 * it never holds a session, key or backend address.
 */
export const buildSidebarRuntimeVersionConfigScript = (
  runtimeVersion: string | undefined,
  forceInitialSidebarOpen?: boolean,
  savedUrl?: string,
): string => {
  const config: {
    runtimeVersion?: string;
    forceInitialSidebarOpen?: boolean;
    savedUrl?: string;
  } = {};

  if (runtimeVersion) {
    config.runtimeVersion = runtimeVersion;
  }

  if (forceInitialSidebarOpen != null) {
    config.forceInitialSidebarOpen = forceInitialSidebarOpen;
  }

  if (savedUrl) {
    config.savedUrl = savedUrl;
  }

  if (Object.keys(config).length === 0) {
    return "";
  }

  return `globalThis.__memexSidebarRuntimeConfig = Object.assign({}, globalThis.__memexSidebarRuntimeConfig, ${JSON.stringify(config)});`;
};

const buildSidebarRuntimeDesktopLayoutConfigScript = (
  forceDesktopSidebarLayout: boolean | undefined,
): string =>
  forceDesktopSidebarLayout === undefined
    ? ""
    : `globalThis.__memexSidebarRuntimeForceDesktopLayout = ${JSON.stringify(forceDesktopSidebarLayout)};`;

const buildHostEnvironmentConfigScript = (
  hostEnvironment: HostEnvironment | undefined,
): string => {
  if (!hostEnvironment) {
    return "";
  }

  return `
(() => {
    const nativeHostEnvironment = ${JSON.stringify(hostEnvironment)};
    const hasHoverSurface =
        typeof globalThis.matchMedia === 'function' &&
        globalThis.matchMedia('(any-hover: hover)').matches;

    globalThis.__memexHostEnvironment = hasHoverSurface
        ? {
              ...nativeHostEnvironment,
              presentation: 'web',
              deviceType: 'desktop',
          }
        : nativeHostEnvironment;
})();`;
};

export const buildInjectedJavaScriptBeforeContentLoaded = (params: {
  preloadScript: string;
  mobileContentScriptRuntimeVersion?: string;
  savedUrl?: string;
  showWebViewLoadingOverlay?: boolean;
  webViewLoadingOverlayBackgroundColor?: string;
  forceInitialSidebarOpen?: boolean;
  hostEnvironment?: HostEnvironment;
  forceDesktopSidebarLayout?: boolean;
}): string => {
  if (
    !params.savedUrl &&
    params.mobileContentScriptRuntimeVersion === undefined &&
    params.forceInitialSidebarOpen === undefined &&
    !params.showWebViewLoadingOverlay &&
    !params.hostEnvironment &&
    params.forceDesktopSidebarLayout === undefined
  ) {
    return params.preloadScript;
  }

  return `${buildHostEnvironmentConfigScript(params.hostEnvironment)}
${buildSidebarRuntimeDesktopLayoutConfigScript(params.forceDesktopSidebarLayout)}
${params.preloadScript}
(() => {
  try {
${buildSidebarRuntimeVersionConfigScript(params.mobileContentScriptRuntimeVersion, params.forceInitialSidebarOpen, params.savedUrl)}
${params.savedUrl ? buildMobileSavedUrlSignalScript(params.savedUrl) : ""}
${params.showWebViewLoadingOverlay ? buildMobileWebViewLoadingOverlayScript({ backgroundColor: params.webViewLoadingOverlayBackgroundColor ?? "var(--background)" }) : ""}
  } catch {
  }
})();
true;`;
};

export const buildMobileContentScriptInjectionScript = (params: {
  mobileContentScriptSource: string;
  runtimeVersion?: string;
  cleanupExisting?: boolean;
  savedUrl?: string;
  hostEnvironment?: HostEnvironment;
  forceDesktopSidebarLayout?: boolean;
}): string => `(() => {
  void (async () => {
${buildHostEnvironmentConfigScript(params.hostEnvironment)}
${buildSidebarRuntimeDesktopLayoutConfigScript(params.forceDesktopSidebarLayout)}
  const requestedRuntimeVersion = ${JSON.stringify(params.runtimeVersion ?? null)};
  const shouldRestartForRuntimeVersion =
    requestedRuntimeVersion != null &&
    globalThis.__memexSidebarRuntimeMounted === true &&
    globalThis.__memexSidebarRuntimeMountedVersion !== requestedRuntimeVersion;
  if (shouldRestartForRuntimeVersion) {
    try {
      if (typeof globalThis.__memex_cleanup === 'function') {
        await globalThis.__memex_cleanup();
      }
    } catch {
    }
    window.location.reload();
    return;
  }
  ${
    params.cleanupExisting
      ? `try {
    if (typeof globalThis.__memex_cleanup === 'function') {
      await globalThis.__memex_cleanup();
    }
  } catch {
  }`
      : ""
  }
  ${
    params.savedUrl
      ? `try {
${buildMobileSavedUrlSignalScript(params.savedUrl)}
  } catch {
  }`
      : ""
  }
  try {
${buildSidebarRuntimeVersionConfigScript(params.runtimeVersion, undefined, params.savedUrl)}
${params.mobileContentScriptSource}
  } catch {
  }
  })();
})();
true;`;

/**
 * The website view's document-start script. The website can read all of it:
 * it holds no session, key or backend address.
 */
export function buildChildInjectedJavaScriptBeforeContentLoaded(params: {
  preloadScript: string;
  mobileContentScriptRuntimeVersion: string | undefined;
  savedUrl?: string;
  forceInitialSidebarOpen: boolean;
  hostEnvironment: HostEnvironment;
  forceDesktopSidebarLayout?: boolean;
}): string {
  const injectedScript = buildInjectedJavaScriptBeforeContentLoaded({
    preloadScript: params.preloadScript,
    mobileContentScriptRuntimeVersion: params.mobileContentScriptRuntimeVersion,
    savedUrl: params.savedUrl,
    forceInitialSidebarOpen: params.forceInitialSidebarOpen,
    hostEnvironment: params.hostEnvironment,
    forceDesktopSidebarLayout: params.forceDesktopSidebarLayout,
  });

  return `${injectedScript}\n${buildMobileWebViewDocumentStartedScript()}`;
}

/**
 * Sets the bottom safe-area inset the native shell measured as a CSS variable
 * on the page. Android System WebView does not report the navigation bar in
 * `env(safe-area-inset-bottom)`, so Memex pages read this variable instead.
 * Android runs the document-start script when the page starts loading, which
 * can be before the new document has its root element; the variable is then
 * set once parsing finishes, before the app's module scripts run.
 */
export const buildNativeSafeAreaInsetScript = (
  bottomInsetPx: number | null,
): string =>
  bottomInsetPx == null
    ? ""
    : `(() => {
  const applyNativeSafeAreaInset = () => {
    document.documentElement.style.setProperty('--memex-native-safe-area-inset-bottom', ${JSON.stringify(`${Math.round(bottomInsetPx)}px`)});
  };
  if (document.documentElement) {
    applyNativeSafeAreaInset();
  } else {
    document.addEventListener('readystatechange', applyNativeSafeAreaInset, { once: true });
  }
})();
`;

/**
 * Runs a script only in a document on `origin`. A web view that navigates to
 * another site runs its document-start script there too.
 */
export const buildOriginGuardedScript = (
  origin: string,
  script: string,
): string => `if (location.origin === ${JSON.stringify(origin)}) {
${script}
}
true;`;

/**
 * Runs a script only in the document at `documentUrl` (its hash ignored). An
 * injection sent during a navigation can run in the next document, which
 * must not get it. `documentUrl` must come from native navigation state.
 *
 * The page can replace globals such as `URL` and prototype methods, so the
 * check reads only `location`'s own unforgeable getters, which return
 * strings, and compares them with `!==` against values native parsed. Both
 * sides use WHATWG URL serialization, so encodings and an empty search ('')
 * match for a URL the web view reported.
 */
export const buildDocumentGuardedScript = (
  documentUrl: string,
  script: string,
): string => {
  const expected = new URL(documentUrl);
  return `(() => {
  if (
    location.origin !== ${JSON.stringify(expected.origin)} ||
    location.pathname !== ${JSON.stringify(expected.pathname)} ||
    location.search !== ${JSON.stringify(expected.search)}
  ) {
    return;
  }
${script}
})();
true;`;
};
