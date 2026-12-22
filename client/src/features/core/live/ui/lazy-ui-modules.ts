import type { BrowserDeviceInfo } from "@/features/ui-environment/types";
import { scheduleAfterIdle } from "@/features/core/utils/schedule-after-idle";
import { waitForNextPaint } from "@/features/core/utils/wait-for-next-paint";

type MemexEditorModule = typeof import("@/features/editor/ui");
type AnnotationEditorModule =
  typeof import("@/features/annotations/ui/annotation-editor");
type ShareDisplayNameGateModule =
  typeof import("@/features/app-runtime/ui/share-display-name-gate");
type MemexStaticContentModule =
  typeof import("@/features/editor/ui/static-content");
type SearchResultCardsModule =
  typeof import("@/features/search/ui/result-cards");
type MarkdownContentModule =
  typeof import("@/features/search/ui/result-cards/utils");
type SearchContainerModule =
  typeof import("@/features/search/ui/search-container");
type TagPickerModule = typeof import("@/features/tag-picker/ui");
type NotesListModule = typeof import("@/features/notes-list/ui");
type ContentEntityOverlaysModule =
  typeof import("@/features/content-entity-actions/ui/overlays");
type AgentPluginSetupModule =
  typeof import("@/features/app-runtime/ui/agent-plugin-setup");
type CreditPricesModule =
  typeof import("@/features/entitlements/ui/credit-price-table");
type SelfHostingAdminPageModule =
  typeof import("@/features/self-hosting/ui/admin-page");
type ServerUpdateNoticeModule =
  typeof import("@/features/self-hosting/ui/server-update-notice");
type ResultCardActionMenuModule =
  typeof import("@/features/search/ui/result-cards/action-menu-overlays");
type ResultCardTemplateEditorModule =
  typeof import("@/features/app-runtime/ui/result-card-template-editor");
type ResultCardMobileActionSheetModule =
  typeof import("@/features/app-runtime/ui/result-card-mobile-action-sheet");
type ResultCardTransferModule =
  typeof import("@/features/obsidian/utils/result-card-format");
type EditorVoiceInputModule =
  typeof import("@/features/voice-input/ui/editor-voice-input");
type AnnotationVoiceInputModule =
  typeof import("@/features/voice-input/ui/annotation-voice-input");
type MobileShareFlowModule =
  typeof import("@/features/mobile-share/ui/share-flow");

/**
 * A UI module that loads the first time a component needs it, so it stays out
 * of the dashboard's first frame. Components render it directly once loaded
 * instead of suspending.
 */
export interface LazyUIModule<Module> {
  /** Shares the load promise across callers. A later call can retry after a rejection. */
  load: () => Promise<Module>;
  /** The loaded module, so a later mount renders it at once. */
  getLoaded: () => Module | null;
}

type PreloadableUIModule<Module> = LazyUIModule<Module> & {
  /** Source path relative to the features directory in the build manifest. */
  source: string;
};

export const createLazyUIModule = <Module>(
  source: string,
  importModule: () => Promise<Module>,
): PreloadableUIModule<Module> => {
  let promise: Promise<Module> | null = null;
  let loaded: Module | null = null;
  return {
    source,
    load: () => {
      promise ??= importModule().then(
        (module) => {
          loaded = module;
          return module;
        },
        (error) => {
          promise = null;
          throw error;
        },
      );
      return promise;
    },
    getLoaded: () => loaded,
  };
};

/** The note editor with tiptap, ProseMirror and KaTeX. */
export const lazyMemexEditor = createLazyUIModule<MemexEditorModule>(
  "editor/index.tsx",
  () => import("@/features/editor/ui"),
);

/**
 * Note and highlight documents rendered without an editor (tiptap, ProseMirror
 * and the static renderer).
 */
export const lazyMemexStaticContent =
  createLazyUIModule<MemexStaticContentModule>(
    "editor/ui/static-content.tsx",
    () => import("@/features/editor/ui/static-content"),
  );

/** The voice input of the chat composers and the note editors. */
export const lazyEditorVoiceInput = createLazyUIModule<EditorVoiceInputModule>(
  "voice-input/ui/editor-voice-input/index.tsx",
  () => import("@/features/voice-input/ui/editor-voice-input"),
);

/** The voice input of an annotation card. It loads the recorder on start. */
export const lazyAnnotationVoiceInput =
  createLazyUIModule<AnnotationVoiceInputModule>(
    "voice-input/ui/annotation-voice-input.tsx",
    () => import("@/features/voice-input/ui/annotation-voice-input"),
  );

/** The composer around the note editor. It loads the editor itself on mount. */
export const lazyAnnotationEditor = createLazyUIModule<AnnotationEditorModule>(
  "annotations/ui/annotation-editor/index.tsx",
  () => import("@/features/annotations/ui/annotation-editor"),
);

/** The result cards render note and highlight content statically until editing. */
export const lazySearchResultCards =
  createLazyUIModule<SearchResultCardsModule>(
    "search/ui/result-cards/index.tsx",
    () =>
      // An annotation card opens the annotation editor with its voice input,
      // so all load together.
      Promise.all([
        import("@/features/search/ui/result-cards"),
        lazyAnnotationEditor.load(),
        lazyAnnotationVoiceInput.load(),
      ]).then(([module]) => module),
  );

/** Markdown text in the style of the result cards, also shown in the chat. */
export const lazyMarkdownContent = createLazyUIModule<MarkdownContentModule>(
  "search/ui/result-cards/utils.tsx",
  () => import("@/features/search/ui/result-cards/utils"),
);

/** The full search surface, also shown as a reference picker in a composer. */
export const lazySearchContainer = createLazyUIModule<SearchContainerModule>(
  "search/ui/search-container/index.tsx",
  () =>
    // Its annotation cards open the annotation editor with its voice input,
    // so all load together.
    Promise.all([
      import("@/features/search/ui/search-container"),
      lazyAnnotationEditor.load(),
      lazyAnnotationVoiceInput.load(),
    ]).then(([module]) => module),
);

/** The desktop tag picker popup opened from a result card. */
export const lazyTagPicker = createLazyUIModule<TagPickerModule>(
  "tag-picker/ui/index.tsx",
  () => import("@/features/tag-picker/ui"),
);

/** The dialog that asks for a display name before a share. */
export const lazyShareDisplayNameGate =
  createLazyUIModule<ShareDisplayNameGateModule>(
    "app-runtime/ui/share-display-name-gate/index.tsx",
    () => import("@/features/app-runtime/ui/share-display-name-gate"),
  );

/** The notes of a content entity. */
export const lazyNotesList = createLazyUIModule<NotesListModule>(
  "notes-list/ui/index.tsx",
  () =>
    // The list shows these with its first frame or on a click, so all load
    // together.
    Promise.all([
      import("@/features/notes-list/ui"),
      lazyTagPicker.load(),
      lazyAnnotationEditor.load(),
      lazyShareDisplayNameGate.load(),
      lazyEditorVoiceInput.load(),
    ]).then(([module]) => module),
);

/** The touch and fullscreen overlays with the tags or notes of a content entity. */
export const lazyContentEntityOverlays =
  createLazyUIModule<ContentEntityOverlaysModule>(
    "content-entity-actions/ui/overlays.tsx",
    () =>
      // The overlay shows the tag picker at once, so both load together.
      Promise.all([
        import("@/features/content-entity-actions/ui/overlays"),
        lazyTagPicker.load(),
      ]).then(([module]) => module),
  );

/** The setup of an AI agent plugin. */
export const lazyAgentPluginSetup = createLazyUIModule<AgentPluginSetupModule>(
  "app-runtime/ui/agent-plugin-setup.tsx",
  () => import("@/features/app-runtime/ui/agent-plugin-setup"),
);

/** The credit price of each kind of item. */
export const lazyCreditPrices = createLazyUIModule<CreditPricesModule>(
  "entitlements/ui/credit-price-table.tsx",
  () => import("@/features/entitlements/ui/credit-price-table"),
);

/** The admin page of a self-hosted server, shown in the settings. */
export const lazySelfHostingAdminPage =
  createLazyUIModule<SelfHostingAdminPageModule>(
    "self-hosting/ui/admin-page.tsx",
    () =>
      // The page shows the credit prices, so both load together.
      Promise.all([
        import("@/features/self-hosting/ui/admin-page"),
        lazyCreditPrices.load(),
      ]).then(([module]) => module),
  );

/** The notice of the in-page sidebar about a server that is too old. */
export const lazyServerUpdateNotice =
  createLazyUIModule<ServerUpdateNoticeModule>(
    "self-hosting/ui/server-update-notice.tsx",
    () => import("@/features/self-hosting/ui/server-update-notice"),
  );

/** The desktop action menu opened from a result card. */
export const lazyResultCardActionMenu =
  createLazyUIModule<ResultCardActionMenuModule>(
    "search/ui/result-cards/action-menu-overlays.tsx",
    () => import("@/features/search/ui/result-cards/action-menu-overlays"),
  );

/** The result copy-template editor dialog opened from a result card action menu. */
export const lazyResultCardTemplateEditor =
  createLazyUIModule<ResultCardTemplateEditorModule>(
    "app-runtime/ui/result-card-template-editor.tsx",
    () => import("@/features/app-runtime/ui/result-card-template-editor"),
  );

/** The mobile action sheet opened when tapping or long-pressing a result card. */
export const lazyResultCardMobileActionSheet =
  createLazyUIModule<ResultCardMobileActionSheetModule>(
    "app-runtime/ui/result-card-mobile-action-sheet.tsx",
    () => import("@/features/app-runtime/ui/result-card-mobile-action-sheet"),
  );

/** Copy, drag, and Obsidian transfer formatting helpers for result cards. */
export const lazyResultCardTransfer =
  createLazyUIModule<ResultCardTransferModule>(
    "obsidian/utils/result-card-format.ts",
    () => import("@/features/obsidian/utils/result-card-format"),
  );

/** Native mobile share flow triggered from a result card's mobile sheet. */
export const lazyMobileShareFlow = createLazyUIModule<MobileShareFlowModule>(
  "mobile-share/ui/share-flow.ts",
  () => import("@/features/mobile-share/ui/share-flow"),
);

type ResultCardPreloadOptions = {
  usesTouchOverlays?: boolean;
  includeAnnotationEditor?: boolean;
  includeSecondaryOverlays?: boolean;
  onError?: (error: unknown, context: string) => void;
};

function getResultCardPreloads(options?: ResultCardPreloadOptions) {
  const modules: [PreloadableUIModule<unknown>, string][] = [
    [lazyMemexStaticContent, "static-content"],
  ];
  if (options?.usesTouchOverlays) {
    modules.push(
      [lazyContentEntityOverlays, "tag-picker-overlay"],
      [lazyResultCardMobileActionSheet, "mobile-action-sheet"],
    );
  } else {
    modules.push(
      [lazyTagPicker, "tag-picker"],
      [lazyResultCardActionMenu, "action-menu"],
    );
  }
  modules.push([lazyResultCardTransfer, "transfer"]);
  if (options?.includeAnnotationEditor) {
    modules.push([lazyMemexEditor, "memex-editor"]);
  }
  if (options?.usesTouchOverlays) {
    modules.push([lazyMobileShareFlow, "mobile-share-flow"]);
  } else if (options?.includeSecondaryOverlays) {
    modules.push([lazyResultCardTemplateEditor, "template-editor"]);
  }
  return modules;
}

/** Loads modules immediately when a card receives hover or keyboard focus. */
export function preloadResultCardInteractiveModules(
  options?: ResultCardPreloadOptions,
): void {
  for (const [module, name] of getResultCardPreloads(options)) {
    if (module.getLoaded() != null) continue;
    void module
      .load()
      .catch((error) =>
        reportLazyLoadErrorOnce(error, (cause) =>
          options?.onError?.(cause, `result-card:preload-${name}`),
        ),
      );
  }
}

let preloadManifest: Promise<Record<string, string[]>> | undefined;
const assetPreloads = new Map<string, Promise<void>>();

function preloadAsset(path: string): Promise<void> {
  const href = new URL(path, import.meta.url).href;
  const existing = assetPreloads.get(href);
  if (existing) return existing;
  if (document.querySelector(`link[href="${href}"], script[src="${href}"]`)) {
    return Promise.resolve();
  }
  const preload = new Promise<void>((resolve, reject) => {
    const link = document.createElement("link");
    link.href = href;
    link.fetchPriority = "low";
    link.crossOrigin = "";
    const isStyle = path.endsWith(".css");
    if (isStyle || !link.relList.supports("modulepreload")) {
      link.rel = "preload";
      link.as = isStyle ? "style" : "script";
    } else {
      link.rel = "modulepreload";
    }
    link.onload = () => resolve();
    link.onerror = () => {
      link.remove();
      reject(new Error(`Could not preload UI asset ${path}`));
    };
    document.head.append(link);
  }).catch((error) => {
    assetPreloads.delete(href);
    throw error;
  });
  assetPreloads.set(href, preload);
  return preload;
}

/** Warms one module at a time after a committed frame. Interaction calls load directly. */
export async function preloadResultCardModulesInBackground(options: {
  signal: AbortSignal;
  deviceInfo: BrowserDeviceInfo;
  scrollRoot?: HTMLElement | null;
  isBusy?: () => boolean;
  onError: NonNullable<ResultCardPreloadOptions["onError"]>;
}): Promise<void> {
  const { signal, deviceInfo, scrollRoot, isBusy, onError } = options;
  let lastScrollAt = -Infinity;
  const onScroll = () => {
    lastScrollAt = performance.now();
  };
  window.addEventListener("scroll", onScroll, {
    capture: true,
    passive: true,
  });
  scrollRoot?.addEventListener("scroll", onScroll, {
    capture: true,
    passive: true,
  });
  const waitForIdle = () =>
    new Promise<void>((resolve) => {
      let cancelIdle: (() => void) | undefined;
      let retryTimer: number | undefined;
      const finish = () => {
        cancelIdle?.();
        window.clearTimeout(retryTimer);
        signal.removeEventListener("abort", finish);
        resolve();
      };
      const schedule = () => {
        cancelIdle = scheduleAfterIdle(() => {
          if (isBusy?.() || performance.now() - lastScrollAt < 120) {
            retryTimer = window.setTimeout(schedule, 32);
          } else {
            finish();
          }
        }, null);
      };
      signal.addEventListener("abort", finish, { once: true });
      if (signal.aborted) finish();
      else schedule();
    });

  try {
    await waitForNextPaint(signal);
    if (signal.aborted) return;
    const modules = getResultCardPreloads({
      usesTouchOverlays:
        deviceInfo.isTouchDevice ||
        deviceInfo.presentation === "touch" ||
        deviceInfo.isMobilePreview,
      includeAnnotationEditor: true,
      includeSecondaryOverlays: true,
    });
    let assets: Record<string, string[]> = {};
    if (import.meta.env.PROD && import.meta.env.VITE_IS_WEB_APP) {
      await waitForIdle();
      if (signal.aborted) return;
      const manifestUrl = new URL(import.meta.url);
      manifestUrl.pathname += ".preloads.json";
      preloadManifest ??= fetch(manifestUrl, { priority: "low" })
        .then(async (response) => {
          if (!response.ok) {
            throw new Error(`UI preload manifest returned ${response.status}`);
          }
          return response.json();
        })
        .catch((error) => {
          preloadManifest = undefined;
          throw error;
        });
      assets = await preloadManifest;
      if (signal.aborted) return;
    }
    // Downloads run in parallel at low priority (no main-thread work);
    // only evaluating the code is spread over idle slots, one at a time.
    const downloads = new Map<PreloadableUIModule<unknown>, Promise<void>>();
    for (const [module] of modules) {
      const paths = assets[module.source];
      if (!paths?.length || module.getLoaded() != null) continue;
      const download = Promise.all(paths.map(preloadAsset)).then(
        () => undefined,
      );
      // Marks the rejection as handled until the loop below awaits it
      // and reports it; an aborted run has nothing left to report.
      download.catch(() => undefined);
      downloads.set(module, download);
    }
    for (const [module, name] of modules) {
      if (module.getLoaded() != null) continue;
      try {
        await downloads.get(module);
        if (signal.aborted) return;
        await waitForIdle();
        if (signal.aborted) return;
        if (module.getLoaded() == null) await module.load();
        if (signal.aborted) return;
      } catch (error) {
        reportLazyLoadErrorOnce(error, (cause) =>
          onError(cause, `result-card:preload-${name}`),
        );
      }
    }
  } catch (error) {
    reportLazyLoadErrorOnce(error, (cause) =>
      onError(cause, "result-card:preload-manifest"),
    );
  } finally {
    window.removeEventListener("scroll", onScroll, true);
    scrollRoot?.removeEventListener("scroll", onScroll, true);
  }
}
const reportedLoadErrors = new WeakSet<object>();

/**
 * Reports a lazy module's load failure once, although the pane and every card
 * awaiting the same load receive the same error.
 */
export function reportLazyLoadErrorOnce(
  error: unknown,
  report: (error: unknown) => void,
): void {
  if (typeof error === "object" && error != null) {
    if (reportedLoadErrors.has(error)) return;
    reportedLoadErrors.add(error);
  }
  report(error);
}
