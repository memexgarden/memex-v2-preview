import { runCacheRead } from "@/features/core/utils/cache-read";
import { Cause, Effect, Exit } from "effect";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { getVisibleNodes } from "../ui/visible-nodes";
import { waitForNextPaint } from "@/features/core/utils/wait-for-next-paint";
import { isTouchMode, usesStaticTagSource } from "./tag-picker-context-queries";
import type { TagPickerOperationContext } from "./tag-picker-operation-context";

type TagPickerSearchOperationsDeps = Pick<
  TagPickerOperationContext,
  | "deps"
  | "runtime"
  | "getSignal"
  | "getState"
  | "setState"
  | "getInputs"
  | "getSnapshot"
>;

const TAG_PICKER_SERVER_PAGE_SIZE = 50;
const TAG_PICKER_SERVER_SEARCH_DEBOUNCE_MS = 200;
const TAG_PICKER_SCROLL_LOAD_MORE_THRESHOLD_PX = 64;

/** Ends when the signal aborts. */
function waitForAbort(signal: AbortSignal): Effect.Effect<void> {
  return Effect.callback<void>((resume) => {
    const abort = () => resume(Effect.void);
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    return Effect.sync(() => signal.removeEventListener("abort", abort));
  });
}

/** Loads a page of tags. A newer search, an account change or a closed picker stops it. */
export function loadServerTags(
  ctx: TagPickerSearchOperationsDeps,
  params: {
    query: string;
    append?: boolean;
  },
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const signal = ctx.getSignal();
    if (signal.aborted || usesStaticTagSource(ctx)) {
      return;
    }
    if (ctx.runtime.pendingServerTagSearchTimeout != null) {
      clearTimeout(ctx.runtime.pendingServerTagSearchTimeout);
      ctx.runtime.pendingServerTagSearchTimeout = null;
    }

    const append = params.append === true;
    const request = ctx.runtime.serverSearch.start();
    const userId = ctx.deps.globalLogic.state.user?.id;
    ctx.runtime.latestServerTagSearchRequestId++;
    const offset = append ? ctx.runtime.serverTagsOffset : 0;

    ctx.setState({
      serverTagsLoadState: "running",
      serverTagsLoadError: null,
      isLoadingMoreServerTags: append,
    });

    const search = Effect.gen(function* () {
      const tags = ctx.deps.globalLogic.plugins.tags;
      const page = {
        query: params.query,
        limit: TAG_PICKER_SERVER_PAGE_SIZE,
        offset,
      };
      const result = yield* tags.searchUserTags(page);
      if (
        signal.aborted ||
        request.aborted ||
        userId !== ctx.deps.globalLogic.state.user?.id
      )
        return;
      const pageTagIds = result.tags.map((tag) => tag.id);
      const nextServerTagIds = append
        ? Array.from(
            new Set([...(ctx.getState().serverTagIds ?? []), ...pageTagIds]),
          )
        : pageTagIds;
      ctx.runtime.serverTagsOffset = offset + pageTagIds.length;

      ctx.setState({
        serverTagIds: nextServerTagIds,
        serverTagsHasMore: result.hasMore,
        serverTagsLoadState: "success",
        serverTagsLoadError: null,
        isLoadingMoreServerTags: false,
      });

      if (
        !isTouchMode(ctx) &&
        !append &&
        ctx.getState().query.trim().length > 0
      ) {
        syncFocusedRowForQuery(ctx, ctx.getState().query);
      }
    });
    const outcome = yield* Effect.exit(
      Effect.raceFirst(search, waitForAbort(request)),
    );
    if (signal.aborted || request.aborted) return;
    const accountChanged = userId !== ctx.deps.globalLogic.state.user?.id;
    if (
      !accountChanged &&
      Exit.isFailure(outcome) &&
      !Cause.hasInterruptsOnly(outcome.cause)
    ) {
      const error = Cause.squash(outcome.cause);
      ctx.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "tag-picker:search-user-tags",
          errorClass: "yellow",
        },
      });
      const message = "Could not load tags";
      ctx.setState({
        serverTagsLoadState: "error",
        serverTagsLoadError: message,
        isLoadingMoreServerTags: false,
      });
      ctx.getInputs().events.emitDetached({
        type: "showError",
        errorCategory: "yellow",
        message,
      });
      return yield* Effect.fail(error);
    }
    if (accountChanged) {
      yield* loadServerTags(ctx, {
        query: ctx.getState().query.trim(),
        append: false,
      });
    }
  });
}

function scheduleServerTagSearch(
  ctx: TagPickerSearchOperationsDeps,
  query: string,
): void {
  ctx.runtime.serverSearch.cancel();
  ctx.runtime.serverTagsOffset = 0;
  ctx.runtime.latestServerTagSearchRequestId += 1;
  if (ctx.runtime.pendingServerTagSearchTimeout != null) {
    clearTimeout(ctx.runtime.pendingServerTagSearchTimeout);
  }
  ctx.runtime.pendingServerTagSearchTimeout = setTimeout(() => {
    ctx.runtime.pendingServerTagSearchTimeout = null;
    void runCacheRead(loadServerTags(ctx, { query, append: false })).catch(
      () => undefined,
    );
  }, TAG_PICKER_SERVER_SEARCH_DEBOUNCE_MS);
}

export async function loadMoreServerTags(
  ctx: TagPickerSearchOperationsDeps,
): Promise<void> {
  if (
    ctx.getSignal().aborted ||
    usesStaticTagSource(ctx) ||
    !ctx.getState().serverTagsHasMore ||
    ctx.getState().isLoadingMoreServerTags ||
    ctx.getState().serverTagsLoadState === "running" ||
    ctx.getState().serverTagsLoadState === "pristine"
  ) {
    return;
  }
  try {
    await runCacheRead(
      loadServerTags(ctx, {
        query: ctx.getState().query.trim(),
        append: true,
      }),
    );
  } catch {
    // Captured and surfaced in state by loadServerTags.
  }
}

export function handleTagListScroll(
  ctx: TagPickerSearchOperationsDeps,
  event: React.UIEvent<HTMLDivElement>,
): void {
  const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
  if (
    scrollHeight - scrollTop - clientHeight <=
    TAG_PICKER_SCROLL_LOAD_MORE_THRESHOLD_PX
  ) {
    void loadMoreServerTags(ctx);
  }
}

export function setLoadMoreSentinelElement(
  ctx: TagPickerSearchOperationsDeps,
  element: HTMLDivElement | null,
): void {
  if (ctx.runtime.loadMoreSentinelElement === element) {
    return;
  }
  ctx.runtime.loadMoreIntersectionObserver?.disconnect();
  ctx.runtime.loadMoreIntersectionObserver = null;
  ctx.runtime.loadMoreSentinelElement = element;
  if (
    element == null ||
    ctx.getSignal().aborted ||
    typeof IntersectionObserver === "undefined"
  ) {
    return;
  }
  const root = element.closest('[data-slot="scroll-area-viewport"]');
  ctx.runtime.loadMoreIntersectionObserver = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        void loadMoreServerTags(ctx);
      }
    },
    {
      root: root instanceof Element ? root : null,
      rootMargin: "0px 0px 80px 0px",
    },
  );
  ctx.runtime.loadMoreIntersectionObserver.observe(element);
}

function syncFocusedRowForQuery(
  ctx: TagPickerSearchOperationsDeps,
  query: string,
): void {
  const visible = getVisibleNodes(ctx.getSnapshot());
  if (visible.length > 0) {
    const lowerQuery = query.trim().toLowerCase();
    let firstMatch = visible[0];
    if (lowerQuery.length > 0) {
      const match = visible.find(
        (node) =>
          node.type === "tag" && node.name.toLowerCase().includes(lowerQuery),
      );
      if (match) firstMatch = match;
    }
    ctx.setState({ focusedRowId: firstMatch.rowId });
  } else {
    ctx.setState({ focusedRowId: undefined });
  }
}

export function setQuery(ctx: TagPickerSearchOperationsDeps, query: string) {
  // Clearing the search puts the selected tags back on top.
  const previousTrimmedQuery = ctx.getState().query.trim();
  const nextTrimmedQuery = query.trim();
  const isSearchReset =
    nextTrimmedQuery.length === 0 && previousTrimmedQuery.length > 0;
  const queryChanged = nextTrimmedQuery !== previousTrimmedQuery;
  ctx.setState({
    query,
    openPlusMenuFolderIds: new Set(),
    ...(isSearchReset ? { frozenListOrder: null } : {}),
    ...(!usesStaticTagSource(ctx) && queryChanged
      ? {
          serverTagsHasMore: false,
          serverTagsLoadState: "running" as TaskState,
          serverTagsLoadError: null,
          isLoadingMoreServerTags: false,
        }
      : {}),
  });
  if (!usesStaticTagSource(ctx) && queryChanged) {
    scheduleServerTagSearch(ctx, nextTrimmedQuery);
  }
  // Touch has no keyboard or hover focus. A focused first row would look selected, as `active` and `selected` share one style.
  if (isTouchMode(ctx)) {
    ctx.setState({ focusedRowId: undefined });
    return;
  }
  syncFocusedRowForQuery(ctx, query);
}

/** Typing in the search field: the field shows the text at once, the list filters after that paint. */
export function typeSearchText(
  ctx: TagPickerSearchOperationsDeps,
  searchText: string,
): void {
  ctx.setState({ searchText });
  if (!ctx.runtime.isTypedSearchScheduled) {
    ctx.runtime.isTypedSearchScheduled = true;
    void applyTypedSearchAfterPaint(ctx);
  }
}

async function applyTypedSearchAfterPaint(
  ctx: TagPickerSearchOperationsDeps,
): Promise<void> {
  const signal = ctx.getSignal();
  await waitForNextPaint(signal);
  if (signal.aborted) {
    return;
  }
  ctx.runtime.isTypedSearchScheduled = false;
  applyTypedSearch(ctx);
}

export function applyTypedSearch(ctx: TagPickerSearchOperationsDeps): void {
  if (ctx.getState().searchText !== ctx.getState().query) {
    setQuery(ctx, ctx.getState().searchText);
  }
}
