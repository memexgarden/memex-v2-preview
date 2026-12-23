import { Effect } from "effect";
import type {
  ContentEntity,
  SelectorEntity,
  TextChunkSelectorEntity,
  TextSelectorEntity,
} from "@app/common/features/page-interactions/types";
import { getContentEntityUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { MEMEX_EXTENSION_COMMANDS } from "@app/common/features/web-extension-api/utils/command-bridge-protocol";
import { resolveEntityFromCache } from "../utils/selector-context";
import { appendHighlightFragment } from "../utils/highlight-text-fragment";
import type { HighlightAnchoringGlobalLogicPluginDependencies } from "./highlight-anchoring-types";

type OpenTextFragmentDeps = Pick<
  HighlightAnchoringGlobalLogicPluginDependencies,
  "runtimeConfig"
> & {
  browser: Pick<
    HighlightAnchoringGlobalLogicPluginDependencies["browser"],
    "openInNewTab"
  >;
  pageInteractions: Pick<
    HighlightAnchoringGlobalLogicPluginDependencies["pageInteractions"],
    "getContentEntities"
  >;
};

type OpenSelectorPageDeps = OpenTextFragmentDeps &
  Pick<
    HighlightAnchoringGlobalLogicPluginDependencies,
    "buildFlags" | "errorHandling" | "services" | "webExtension"
  > & {
    events: Pick<
      HighlightAnchoringGlobalLogicPluginDependencies["events"],
      "emitDetached"
    >;
    pageInteractions: Pick<
      HighlightAnchoringGlobalLogicPluginDependencies["pageInteractions"],
      "openPageAndScrollToSelector"
    >;
  };

/**
 * Opens the page of a selector that is not on the current page, and scrolls to
 * the selector there. Without the extension, a text fragment link shows the
 * quote.
 */
export async function openSelectorPage({
  deps,
  getContentEntities,
  selector,
  signal,
}: {
  deps: OpenSelectorPageDeps;
  getContentEntities: () => Record<string, ContentEntity>;
  selector: SelectorEntity;
  signal: AbortSignal;
}): Promise<void> {
  const { isWebApp } = deps.buildFlags;

  try {
    if (isWebApp) {
      if (!deps.webExtension.isCommandBridgeReady()) {
        if (
          selector.selector_type === "text_selector" ||
          selector.selector_type === "text_chunk"
        ) {
          await openInNewTabWithFragment({
            deps,
            getContentEntities,
            selector,
            signal,
          });
        }
        return;
      }
      openPageWithExtension({ deps, getContentEntities, selector, signal });
    } else {
      await deps.pageInteractions.openPageAndScrollToSelector({
        contentId: selector.target_id,
        selectorId: selector.id,
      });
    }
  } catch (error) {
    if (signal.aborted) return;
    deps.services.logger.error("Failed to open page and scroll to selector", {
      error,
    });
  }
}

function openPageWithExtension({
  deps,
  getContentEntities,
  selector,
  signal,
}: {
  deps: OpenSelectorPageDeps;
  getContentEntities: () => Record<string, ContentEntity>;
  selector: SelectorEntity;
  signal: AbortSignal;
}): void {
  const open = Effect.gen(function* () {
    const response = yield* deps.webExtension.sendCommandBridgeMessage({
      type: MEMEX_EXTENSION_COMMANDS.openPageAndScrollToSelector,
      contentId: selector.target_id,
      selectorId: selector.id,
    });
    if (response.status !== "success") {
      return yield* Effect.fail(
        new Error(response.message ?? "The extension could not open the page"),
      );
    }
  });
  void Effect.runPromise(open, { signal }).catch((error) => {
    if (signal.aborted) return;
    deps.services.logger.error("Failed to send message to extension", {
      error,
    });
    deps.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "annotations:open-page-and-scroll-to-selector",
        errorClass: "yellow",
      },
    });
    // Fallback to text fragments if extension fails.
    if (
      selector.selector_type === "text_selector" ||
      selector.selector_type === "text_chunk"
    ) {
      void openInNewTabWithFragment({
        deps,
        getContentEntities,
        selector,
        signal,
      });
      return;
    }
    deps.events.emitDetached({
      type: "showError",
      errorCategory: "red",
      message:
        error instanceof Error
          ? error.message
          : "The extension could not open the page",
    });
  });
}

async function openInNewTabWithFragment({
  deps,
  getContentEntities,
  selector,
  signal,
}: {
  deps: OpenTextFragmentDeps;
  getContentEntities: () => Record<string, ContentEntity>;
  selector: TextSelectorEntity | TextChunkSelectorEntity;
  signal: AbortSignal;
}): Promise<void> {
  let contentEntity = resolveEntityFromCache(
    getContentEntities(),
    selector.target_id,
  );
  if (!contentEntity && selector.target_entity) {
    contentEntity = selector.target_entity as ContentEntity;
  }
  if (!contentEntity) {
    const entities = await deps.pageInteractions.getContentEntities({
      contentIds: [selector.target_id],
    });
    contentEntity = entities[0];
  }

  if (contentEntity && !signal.aborted) {
    let url = getContentEntityUrl(contentEntity, deps.runtimeConfig);

    if (url) {
      url = appendHighlightFragment(url, selector);
      deps.browser.openInNewTab(url);
    }
  }
}
