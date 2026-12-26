import { Effect } from "effect";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import type {
  ContentScriptHotReloadControls,
  ContentScriptUiMountContext,
  MountedInPageUi,
} from "./content-script-ui-types";
import {
  CONTENT_SCRIPT_HOT_UI_BUNDLE_FILE,
  CONTENT_SCRIPT_HOT_UI_POLL_INTERVAL_MS,
  CONTENT_SCRIPT_HOT_UI_STYLE_FILE,
  CONTENT_SCRIPT_HOT_UI_VERSION_FILE,
} from "./content-script-hot-ui-constants";

interface HotUiModule {
  mountInPageUi(
    context: ContentScriptUiMountContext,
  ): Promise<MountedInPageUi> | MountedInPageUi;
}

interface HotUiVersionManifest {
  version: string;
}

export async function mountHotReloadableInPageUi(
  context: ContentScriptUiMountContext,
): Promise<MountedInPageUi> {
  const version = await runCacheRead(readHotUiVersion);
  const moduleUrl = chrome.runtime.getURL(CONTENT_SCRIPT_HOT_UI_BUNDLE_FILE);
  const hotUiModule = (await import(
    /* @vite-ignore */ `${moduleUrl}?memexHotUiVersion=${encodeURIComponent(version)}`
  )) as unknown;
  const mountInPageUi = getHotUiMountFunction(hotUiModule, version);
  syncHotUiStyles(context.shadowRoot, version);
  const mountedUi = await mountInPageUi(context);

  return {
    ...mountedUi,
    version,
  };
}

export function setupHotUiReload(
  controls: ContentScriptHotReloadControls,
): () => void {
  const closed = new AbortController();
  let isReloadPending = false;
  let lastInitialRecoveryFailedVersion: string | null = null;

  const dispose = () => {
    closed.abort();
    window.clearInterval(pollingHandle);
    window.removeEventListener("focus", visibilityListener);
    document.removeEventListener("visibilitychange", visibilityListener);
  };

  const recoverInitialMount = (nextVersion: string) => {
    const failedVersion =
      controls.getFailedUiVersion() ?? lastInitialRecoveryFailedVersion;
    if (failedVersion === nextVersion) return Effect.void;

    isReloadPending = true;
    return cacheRead(() => controls.reloadUi("initial-mount-recovery")).pipe(
      Effect.map((outcome) => {
        lastInitialRecoveryFailedVersion =
          outcome.status === "failed" ? nextVersion : null;
      }),
      Effect.ensuring(
        Effect.sync(() => {
          isReloadPending = false;
        }),
      ),
    );
  };

  const reloadForNewVersion = Effect.gen(function* () {
    const nextVersion = yield* readHotUiVersion;
    if (
      isReloadPending ||
      document.visibilityState !== "visible" ||
      !document.hasFocus()
    ) {
      return;
    }
    const currentVersion = controls.getCurrentUiVersion();
    if (currentVersion == null) {
      yield* recoverInitialMount(nextVersion);
    } else if (nextVersion !== currentVersion) {
      isReloadPending = true;
      window.location.reload();
    }
  });

  const maybeReloadPage = () => {
    if (closed.signal.aborted || isReloadPending) return;
    void runCacheRead(reloadForNewVersion, closed.signal).catch((error) => {
      if (closed.signal.aborted) return;
      if (isExtensionContextInvalidatedError(error)) {
        dispose();
        return;
      }
      controls.handleReloadError(error);
    });
  };

  const pollingHandle = window.setInterval(
    maybeReloadPage,
    CONTENT_SCRIPT_HOT_UI_POLL_INTERVAL_MS,
  );

  const visibilityListener = () => {
    if (document.visibilityState === "visible") {
      maybeReloadPage();
    }
  };

  window.addEventListener("focus", visibilityListener);
  document.addEventListener("visibilitychange", visibilityListener);

  return dispose;
}

function isExtensionContextInvalidatedError(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message.includes("Extension context invalidated")
  );
}

const readHotUiVersion = Effect.gen(function* () {
  const response = yield* cacheRead(async (signal) => {
    const versionUrl = chrome.runtime.getURL(
      CONTENT_SCRIPT_HOT_UI_VERSION_FILE,
    );
    return fetch(`${versionUrl}?memexHotUiPoll=${Date.now().toString()}`, {
      cache: "no-store",
      signal,
    });
  });
  if (!response.ok) {
    return yield* Effect.fail(
      new Error(`Hot UI version manifest unavailable (${response.status})`),
    );
  }

  const manifest = yield* cacheRead(
    (): Promise<Partial<HotUiVersionManifest>> => response.json(),
  );
  if (typeof manifest.version !== "string" || manifest.version.length === 0) {
    return yield* Effect.fail(new Error("Hot UI version manifest is invalid"));
  }
  return manifest.version;
});

function getHotUiMountFunction(
  hotUiModule: unknown,
  version: string,
): HotUiModule["mountInPageUi"] {
  if (
    typeof hotUiModule === "object" &&
    hotUiModule != null &&
    "mountInPageUi" in hotUiModule &&
    typeof hotUiModule.mountInPageUi === "function"
  ) {
    return hotUiModule.mountInPageUi as HotUiModule["mountInPageUi"];
  }

  const exportedKeys =
    typeof hotUiModule === "object" && hotUiModule != null
      ? Object.keys(hotUiModule)
      : [];
  const details =
    exportedKeys.length > 0 ? exportedKeys.join(", ") : "(no exports)";
  throw new Error(
    `Hot UI bundle for version ${version} is missing mountInPageUi. Exports: ${details}`,
    {
      cause: { version },
    },
  );
}

function syncHotUiStyles(shadowRoot: ShadowRoot, version: string) {
  const existingLink = shadowRoot.getElementById(
    "memex-hot-ui-dev-styles",
  ) as HTMLLinkElement | null;
  const nextHref = `${chrome.runtime.getURL(CONTENT_SCRIPT_HOT_UI_STYLE_FILE)}?memexHotUiVersion=${encodeURIComponent(version)}`;

  if (existingLink?.href === nextHref) {
    return;
  }

  existingLink?.remove();

  const link = document.createElement("link");
  link.id = "memex-hot-ui-dev-styles";
  link.rel = "stylesheet";
  link.href = nextHref;
  shadowRoot.prepend(link);
}
