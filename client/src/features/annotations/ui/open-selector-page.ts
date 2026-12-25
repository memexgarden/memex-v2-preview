import { Cause, Effect } from "effect";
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

interface OpenSelectorPageRequest {
  deps: OpenSelectorPageDeps;
  getContentEntities: () => Record<string, ContentEntity>;
  selector: SelectorEntity;
  signal: AbortSignal;
}

const OPEN_PAGE_ERROR_CONTEXT = "annotations:open-page-and-scroll-to-selector";

const OPEN_PAGE_ERROR_MESSAGE = "Could not open the page of the highlight.";

/** A reason that the user can read. The error message shows it. */
export class HighlightPageError extends Error {}

/**
 * Opens the page of a selector that is not on the current page, and scrolls to
 * the selector there. Without the extension, a text fragment link shows the
 * quote.
 */
export function openSelectorPage(
  request: OpenSelectorPageRequest,
): Effect.Effect<void> {
  return Effect.suspend(() => {
    const { deps, selector, signal } = request;
    if (deps.buildFlags.isWebApp && deps.webExtension.isCommandBridgeReady()) {
      // The answer of the extension can take long, and no caller needs it. A
      // newer jump must not stop it, but the end of the plugin does.
      return Effect.sync(() => {
        void Effect.runPromiseExit(openPageWithExtension(request), { signal });
      });
    }
    const opening = deps.buildFlags.isWebApp
      ? openTextFragment(request)
      : Effect.tryPromise({
          try: () =>
            deps.pageInteractions.openPageAndScrollToSelector({
              contentId: selector.target_id,
              selectorId: selector.id,
            }),
          catch: (error) => error,
        });
    return opening.pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => reportOpenFailure(request, Cause.squash(cause))),
      ),
    );
  });
}

function reportOpenFailure(
  { deps, signal }: Pick<OpenSelectorPageRequest, "deps" | "signal">,
  error: unknown,
): void {
  if (signal.aborted) return;
  deps.services.logger.error("Failed to open page and scroll to selector", {
    error,
  });
  deps.errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options: { context: OPEN_PAGE_ERROR_CONTEXT, errorClass: "yellow" },
  });
  deps.events.emitDetached({
    type: "showError",
    errorCategory: "red",
    message:
      error instanceof HighlightPageError
        ? `${OPEN_PAGE_ERROR_MESSAGE} ${error.message}`
        : OPEN_PAGE_ERROR_MESSAGE,
  });
}

function openPageWithExtension(
  request: OpenSelectorPageRequest,
): Effect.Effect<void> {
  const { deps, selector } = request;
  return Effect.gen(function* () {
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
  }).pipe(
    Effect.catchCause((cause) =>
      openPageWithoutExtension(request, Cause.squash(cause)),
    ),
  );
}

/** Falls back to a text fragment link, or shows the error of the extension. */
function openPageWithoutExtension(
  request: OpenSelectorPageRequest,
  error: unknown,
): Effect.Effect<void> {
  const { deps, selector, signal } = request;
  return Effect.suspend(() => {
    if (signal.aborted) return Effect.void;
    deps.services.logger.error("Failed to send message to extension", {
      error,
    });
    deps.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context: OPEN_PAGE_ERROR_CONTEXT, errorClass: "yellow" },
    });
    if (isTextSelector(selector)) {
      return openTextFragment(request).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => reportOpenFailure(request, Cause.squash(cause))),
        ),
      );
    }
    deps.events.emitDetached({
      type: "showError",
      errorCategory: "red",
      message:
        error instanceof Error
          ? error.message
          : "The extension could not open the page",
    });
    return Effect.void;
  });
}

function isTextSelector(
  selector: SelectorEntity,
): selector is TextSelectorEntity | TextChunkSelectorEntity {
  return (
    selector.selector_type === "text_selector" ||
    selector.selector_type === "text_chunk"
  );
}

/** Opens a link that shows the quote. Only a text selector has a quote. */
function openTextFragment({
  deps,
  getContentEntities,
  selector,
  signal,
}: Omit<OpenSelectorPageRequest, "deps"> & {
  deps: OpenTextFragmentDeps;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    if (!isTextSelector(selector)) {
      return yield* Effect.fail(
        new HighlightPageError(
          "Only the Memex extension can open this highlight.",
        ),
      );
    }
    let contentEntity =
      resolveEntityFromCache(getContentEntities(), selector.target_id) ??
      (selector.target_entity as ContentEntity | undefined);
    if (!contentEntity) {
      const entities = yield* Effect.tryPromise({
        try: () =>
          deps.pageInteractions.getContentEntities({
            contentIds: [selector.target_id],
          }),
        catch: (error) => error,
      });
      contentEntity = entities[0];
    }
    if (signal.aborted) return;
    if (!contentEntity) {
      return yield* Effect.fail(
        new HighlightPageError("The page was not found."),
      );
    }
    const url = getContentEntityUrl(contentEntity, deps.runtimeConfig);
    if (!url) {
      return yield* Effect.fail(
        new HighlightPageError("The page has no web address."),
      );
    }
    deps.browser.openInNewTab(appendHighlightFragment(url, selector));
  });
}
