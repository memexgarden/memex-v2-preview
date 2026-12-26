import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import {
  DEFAULT_UI_THEME_PREFERENCE,
  resolveUIThemePreference,
} from "@/features/ui-theme/utils/ui-theme-bootstrap";
import { buildSharedExternalUrlPath } from "@app/common/features/core/utils/content/shared-link-url";

export type PermissionReason = "auto-update" | "video-transcription";

const getRequestedPermissionReason = (): PermissionReason | null => {
  const requestedReason = new URLSearchParams(window.location.search).get(
    "request_permissions",
  );

  if (
    requestedReason === "auto-update" ||
    requestedReason === "video-transcription"
  ) {
    return requestedReason;
  }

  return null;
};

const getRequestedTabId = (): number | null => {
  const rawTabId = new URLSearchParams(window.location.search).get("tabId");
  if (!rawTabId) {
    return null;
  }

  const parsedTabId = Number.parseInt(rawTabId, 10);
  return Number.isNaN(parsedTabId) ? null : parsedTabId;
};

function getRouteFromHash(hash: string): string {
  const rawRoute = hash.slice(1);
  if (!rawRoute) {
    return "help";
  }
  return rawRoute.split("?")[0] || "help";
}

function getViewerUrlFromSearch(search: string): string | null {
  const params = new URLSearchParams(search);
  return (
    params.get("viewerUrl")?.trim() || params.get("viewer_url")?.trim() || null
  );
}

function getRouteFromLocation(): string {
  return getRouteFromHash(window.location.hash);
}

function getViewerSearchFromHash(hash: string): string {
  const rawRoute = hash.slice(1);
  const queryIndex = rawRoute.indexOf("?");
  if (queryIndex === -1) {
    return "";
  }
  return rawRoute.slice(queryIndex + 1);
}

export function getViewerRedirectUrlFromLocation(): string | null {
  const viewerUrl = getViewerUrlFromSearch(window.location.search);
  if (viewerUrl) {
    return getMemexUrl(
      buildSharedExternalUrlPath({ url: viewerUrl, mode: "notes" }),
    );
  }

  if (getRouteFromHash(window.location.hash) !== "viewer") {
    return null;
  }

  const viewerSearch = getViewerSearchFromHash(window.location.hash);
  const viewerParams = new URLSearchParams(viewerSearch);
  const hashViewerUrl = viewerParams.get("url")?.trim();
  if (hashViewerUrl) {
    return getMemexUrl(
      buildSharedExternalUrlPath({
        url: hashViewerUrl,
        mode: "notes",
      }),
    );
  }

  const contentId = viewerParams.get("contentId")?.trim();
  return contentId
    ? getMemexUrl(`/read/${encodeURIComponent(contentId)}`)
    : null;
}

/** A failure is only logged: the page can also load the script again itself. */
function reinjectContentScriptEffect(
  logger: LoggerServiceInterface,
): Effect.Effect<void> {
  return Effect.gen(function* () {
    let targetTabId = getRequestedTabId() ?? undefined;
    if (!targetTabId) {
      const tabs = yield* cacheRead(() => chrome.tabs.query({ active: true }));
      const currentWindow = yield* cacheRead(() => chrome.windows.getCurrent());
      targetTabId = tabs.find((tab) => tab.windowId !== currentWindow.id)?.id;
    }
    if (!targetTabId) return;
    const target = { tabId: targetTabId };
    yield* cacheRead(() =>
      chrome.scripting.executeScript({ target, files: ["content-script.js"] }),
    );
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() =>
        logger.error("Failed to reinject content script", { error }),
      ),
    ),
  );
}

/** The grant is a change of the user, so it finishes and logs after the page closes. */
function grantPagePermissionEffect(params: {
  onboarding: OptionsPageLogicDependencies["bgModules"]["onboarding"];
  logger: LoggerServiceInterface;
}): Effect.Effect<boolean> {
  return Effect.gen(function* () {
    // Chrome needs the click, so nothing can wait before this request.
    const granted = yield* cacheRead(() =>
      chrome.permissions.request({
        origins: ["<all_urls>"],
        permissions: ["scripting"],
      }),
    );
    if (!granted) return false;

    yield* cacheRead(() => params.onboarding.onAutoUpdatePermissionGranted());
    yield* reinjectContentScriptEffect(params.logger);
    return true;
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        params.logger.error("Failed to grant the page permission", { error });
        return false;
      }),
    ),
    Effect.uninterruptible,
  );
}

export interface OptionsPageState {
  route: string;
  showPermissionPrompt: boolean;
  autoAttemptFailed: boolean;
  isPermissionProcessing: boolean;
  permissionReason: PermissionReason | null;
  initialTheme: "light" | "dark" | null;
}

export interface OptionsPageLogicDependencies {
  logger: LoggerServiceInterface;
  bgModules: BackgroundModuleRemoteInterfaces;
}

export class OptionsPageLogic extends Logic<
  OptionsPageLogicDependencies,
  OptionsPageState
> {
  constructor(deps: OptionsPageLogicDependencies) {
    super({
      deps,
      initialState: {
        route: getRouteFromLocation(),
        showPermissionPrompt: false,
        autoAttemptFailed: false,
        isPermissionProcessing: false,
        permissionReason: null,
        initialTheme: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    const viewerRedirectUrl = getViewerRedirectUrlFromLocation();
    if (viewerRedirectUrl) {
      window.location.replace(viewerRedirectUrl);
      return;
    }

    const signal = this.signal;
    void runCacheRead(this.loadInitialTheme(signal), signal).catch((error) => {
      if (signal.aborted) return;
      this.deps.logger.error("Failed to load initial theme", { error });
      this.setState({
        initialTheme: resolveUIThemePreference(DEFAULT_UI_THEME_PREFERENCE),
      });
    });

    const isAutoUpdateReq =
      new URLSearchParams(window.location.search).get("request_auto_update") ===
      "true";
    const requestedReason = getRequestedPermissionReason();

    if (isAutoUpdateReq || requestedReason) {
      this.setState({
        permissionReason: requestedReason || "auto-update",
        showPermissionPrompt: true,
        isPermissionProcessing: true,
      });

      void this.requestPermissionAccess();
    }

    window.addEventListener("hashchange", this.handleHashChange);
    this.registerCleanup(() =>
      window.removeEventListener("hashchange", this.handleHashChange),
    );
  }

  private handleHashChange = (): void => {
    const viewerRedirectUrl = getViewerRedirectUrlFromLocation();
    if (viewerRedirectUrl) {
      window.location.replace(viewerRedirectUrl);
      return;
    }
    this.setState({ route: getRouteFromLocation() });
  };

  /** Reads the stored theme, which can need some tries while the worker starts. */
  private loadInitialTheme(signal: AbortSignal): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      let storedTheme: unknown = null;
      for (let i = 0; i < 5; i++) {
        if (signal.aborted) return;
        storedTheme = yield* Effect.tryPromise({
          try: () => this.deps.bgModules.settings.getLocalSetting("ui-theme"),
          catch: (error) => error,
        }).pipe(Effect.orElseSucceed(() => null));
        if (storedTheme) break;
        yield* Effect.sleep(100);
      }
      this.setState({
        initialTheme: resolveUIThemePreference(
          storedTheme === "light" ||
            storedTheme === "dark" ||
            storedTheme === "system"
            ? storedTheme
            : DEFAULT_UI_THEME_PREFERENCE,
        ),
      });
    });
  }

  /** The grant is a change of the user, so it finishes after the page closes. */
  private requestPermissionAccess(): Promise<void> {
    const { bgModules, logger } = this.deps;
    const { signal } = this;
    return runCacheRead(
      grantPagePermissionEffect({
        onboarding: bgModules.onboarding,
        logger,
      }).pipe(
        Effect.map((granted) => {
          if (signal.aborted) return;
          if (!granted) {
            this.setState({
              isPermissionProcessing: false,
              autoAttemptFailed: true,
            });
            return;
          }
          window.close();
        }),
      ),
    );
  }

  grantPermission = async (): Promise<void> => {
    this.setState({ isPermissionProcessing: true });
    await this.requestPermissionAccess();
  };

  cancelPermissionPrompt = (): void => {
    this.setState({ showPermissionPrompt: false });
    window.close();
  };
}
