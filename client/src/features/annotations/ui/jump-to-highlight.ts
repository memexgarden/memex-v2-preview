import { Cause, Effect } from "effect";
import type { SelectorEntity } from "@app/common/features/page-interactions/types";
import type { HighlightElement } from "../utils/highlighter";
import { isSelectorOnCurrentPage } from "../utils/selector-context";
import type { HighlightAnchoringGlobalLogicPluginDependencies } from "./highlight-anchoring-types";
import { openSelectorPage } from "./open-selector-page";

const PLACED_CHECK_INTERVAL_MS = 200;
const JUMP_SELECTOR_TYPES = new Set<SelectorEntity["selector_type"]>([
  "text_selector",
  "text_chunk",
  "image",
  "drawing",
]);

interface HighlightJump {
  deps: HighlightAnchoringGlobalLogicPluginDependencies;
  contentId: string;
  signal: AbortSignal;
  findPlaced: () => HighlightElement[] | undefined;
  /** True while the page still gets the highlights that it did not show yet. */
  isPlacingHighlights: () => boolean;
  isHiddenByFilter: (selector: SelectorEntity) => boolean;
  /** True when another part of the app scrolls to the highlights here. */
  isScrolledElsewhere: () => boolean;
  render: (selector: SelectorEntity) => Effect.Effect<void, unknown>;
  scrollTo: (highlights: HighlightElement[]) => void;
}

/** Scrolls to a highlight of this page, or opens the page that has it. */
export function jumpToHighlight(
  jump: HighlightJump,
): Effect.Effect<void, unknown> {
  const { deps, contentId, findPlaced } = jump;
  return Effect.gen(function* () {
    const { contentEntities, currentContentEntity } = deps.getGlobalState();
    const entity = contentEntities[contentId];
    if (entity?.type !== "selector") {
      deps.services.logger.error("Selector not found", { contentId });
      if (entity || deps.browser.hasViewerIntegration()) return;
      return yield* Effect.fail(new Error("The highlight is not available."));
    }

    const selector = entity as SelectorEntity;
    if (
      !isSelectorOnCurrentPage({
        cache: contentEntities,
        currentContentEntityId: currentContentEntity,
        selector,
      })
    ) {
      if (deps.isExtensionContextInvalid()) return;
      return yield* Effect.promise(() =>
        openSelectorPage({
          deps,
          getContentEntities: () => deps.getGlobalState().contentEntities,
          selector,
          signal: jump.signal,
        }),
      );
    }

    const canReport =
      !jump.isScrolledElsewhere() &&
      JUMP_SELECTOR_TYPES.has(selector.selector_type);
    if (canReport && !findPlaced() && jump.isHiddenByFilter(selector)) {
      return yield* Effect.fail(
        new Error("Only your own notes are shown now."),
      );
    }

    // A newer jump stops the wait, but other callers can wait for this render.
    const place = Effect.suspend(() =>
      findPlaced()
        ? Effect.void
        : Effect.uninterruptible(jump.render(selector)),
    );
    yield* place;
    if (!findPlaced() && jump.isPlacingHighlights()) {
      while (!findPlaced() && jump.isPlacingHighlights()) {
        yield* Effect.sleep(PLACED_CHECK_INTERVAL_MS);
      }
      yield* place;
    }

    const highlights = findPlaced();
    if (highlights) return jump.scrollTo(highlights);
    if (canReport) {
      return yield* Effect.fail(
        new Error("The page does not show the highlighted content."),
      );
    }
  });
}

export function reportJumpFailure(
  deps: Pick<
    HighlightAnchoringGlobalLogicPluginDependencies,
    "errorHandling" | "events"
  >,
  cause: Cause.Cause<unknown>,
): void {
  const error = Cause.squash(cause);
  deps.errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options: {
      context: "annotations:scroll-to-highlight",
      errorClass: "yellow",
    },
  });
  // The error box shows red errors only.
  deps.events.emitDetached({
    type: "showError",
    errorCategory: "red",
    message: `Could not scroll to this highlight. ${error instanceof Error ? error.message : String(error)}`,
  });
}
