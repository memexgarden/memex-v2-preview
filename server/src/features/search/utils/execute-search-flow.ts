import type {
  SearchSessionRankedList,
  SearchSessionWriter,
} from "./search-session-store";
import type {
  SearchFlowOptions,
  SearchFlowContext,
} from "./prepare-search-flow";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { outputFromSession } from "./search-session-pages";
import { sessionView } from "./search-session-view";
import { rebuildSearchSessionPayload } from "./rebuild-search-session";
import { executeFreshSearch } from "./execute-fresh-search";
import type { MemorySearchSession } from "./types";

const SESSION_BUILD_WAIT_MS = 12_000;

async function awaitSessionBuild(
  entry: MemorySearchSession,
  signal: AbortSignal,
) {
  if (entry.state.status === "ready") return entry.state.payload;
  signal.throwIfAborted();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const interrupted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    timeout = setTimeout(
      () =>
        reject(
          new Error(
            "Search results are still being prepared. Try loading this page again.",
          ),
        ),
      SESSION_BUILD_WAIT_MS,
    );
  });
  try {
    return await Promise.race([entry.state.promise, interrupted]);
  } finally {
    clearTimeout(timeout);
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

/** Answers a request from its session, or searches again. */
export async function executeSearchFlow(
  context: SearchFlowContext,
  options: SearchFlowOptions,
  effectiveDeps: FunctionHandlerDeps,
  writer?: SearchSessionWriter,
) {
  const { searchSessionStore } = effectiveDeps.searchWorkflow;
  const {
    input,
    key,
    listener,
    userId,
    requestedLimit,
    requestedOffset,
    flowStartedAt,
    candidateBlockStart,
    blockWidth,
    rerankSessionKey,
    searchSessionBaseInput,
    signature,
  } = context;
  const compactCards = options.compactCards === true;
  let entry =
    key && input.reuseSearchSession !== false
      ? input.searchSessionId
        ? searchSessionStore.get(userId, input.searchSessionId, key)
        : searchSessionStore.findLatest(userId, key)
      : undefined;
  let session: SearchSessionRankedList | undefined;
  if (entry) {
    const payload = await awaitSessionBuild(
      entry,
      effectiveDeps.request.signal,
    );
    if (!listener.configured) {
      const marker =
        await effectiveDeps.storage.search.getUserLibraryChangeMarker(userId);
      searchSessionStore.observeLibraryMarker(userId, marker);
    }
    if (
      (!listener.configured &&
        payload.libraryChangeMarker !==
          searchSessionStore.libraryMarker(userId)) ||
      !searchSessionStore.isCurrent(entry)
    ) {
      searchSessionStore.delete(entry);
      entry = undefined;
    } else {
      session = { entry, payload };
    }
  }
  const rankedSession = rerankSessionKey ? session : undefined;
  const searchSessionListExists = session != null;
  const rebuilding = Boolean(
    key &&
    !session &&
    input.searchSessionId &&
    requestedOffset > 0 &&
    input.reuseSearchSession !== false,
  );
  const reportSession = (source: "rebuilt" | "memory") =>
    options.onServerTimings?.({
      sessionSource: source,
      sessionMs: Date.now() - flowStartedAt,
    });
  const outputFromRankedBlock = async (session: SearchSessionRankedList) => {
    const payload =
      candidateBlockStart === session.payload.rerankedBlock?.start
        ? session.payload
        : session.payload.followingBlocks?.[candidateBlockStart];
    const block = payload?.rerankedBlock;
    if (!payload || !block) return undefined;
    const localOffset = requestedOffset - candidateBlockStart;
    const output = await outputFromSession({
      input,
      deps: effectiveDeps,
      session: { ...session, payload },
      ids: payload.baseResultIds,
      offset: localOffset,
      limit: requestedLimit,
      compactCards,
      onBuild: options.onSearchSessionBuild,
    });
    const consumed =
      localOffset + requestedLimit >= payload.baseResultIds.length;
    return {
      ...output,
      meta: {
        ...output.meta,
        offset: requestedOffset,
        rerankApplied: block.rerankApplied,
        baseResultIds: block.candidateIds.slice(
          localOffset,
          localOffset + requestedLimit,
        ),
        hasMore: !consumed || block.candidateIds.length === blockWidth,
        nextOffset: consumed
          ? candidateBlockStart + block.candidateIds.length
          : requestedOffset + requestedLimit,
      },
    };
  };
  if (rankedSession) {
    const version = rankedSession.entry.filteredViews;
    const output = await outputFromRankedBlock(rankedSession);
    if (
      output &&
      writer?.valid() &&
      version === rankedSession.entry.filteredViews
    ) {
      reportSession("memory");
      return output;
    }
  }
  const extendingSession =
    rankedSession?.payload.nextBlockStart === candidateBlockStart
      ? rankedSession
      : undefined;
  const outputFromList = async (list: SearchSessionRankedList) => {
    if (!searchSessionBaseInput) return;
    const view = await sessionView({
      input,
      baseInput: searchSessionBaseInput,
      deps: effectiveDeps,
      userId,
      session: list,
      signature,
      memoize: listener.isHealthy(),
    });
    if (
      !list.payload.listComplete &&
      (requestedOffset === 0 || view.eligibleContentIds
        ? view.ids.length < requestedOffset + requestedLimit
        : requestedOffset >= view.ids.length)
    )
      return;
    return outputFromSession({
      input,
      deps: effectiveDeps,
      session: list,
      ids: view.ids,
      offset: requestedOffset,
      limit: requestedLimit,
      compactCards,
      onBuild: options.onSearchSessionBuild,
    });
  };
  if (session && searchSessionBaseInput) {
    const version = session.entry.filteredViews;
    const output = await outputFromList(session);
    if (output && writer?.valid() && version === session.entry.filteredViews) {
      reportSession("memory");
      return output;
    }
  }
  const baseline = listener.configured
    ? undefined
    : searchSessionStore.libraryMarker(userId);
  let rebuiltEntry: MemorySearchSession | undefined;
  if (
    rebuilding &&
    key &&
    searchSessionBaseInput &&
    input.searchSessionId &&
    writer?.valid()
  ) {
    const promise = rebuildSearchSessionPayload({
      context,
      deps: effectiveDeps,
      searchSessionBaseInput,
      baseline,
    });
    const building = searchSessionStore.put(
      userId,
      key,
      { status: "building", promise },
      input.searchSessionId,
    );
    try {
      const payload = await promise;
      building.state = { status: "ready", payload };
      rebuiltEntry = building;
      searchSessionStore.resize(building);
      const output = await outputFromList({ entry: building, payload });
      if (output && writer.valid()) {
        reportSession("rebuilt");
        return {
          ...output,
          meta: {
            ...output.meta,
            searchSessionRebuilt: true,
            searchSessionReused: false,
          },
        };
      }
    } catch (error) {
      searchSessionStore.delete(building);
      effectiveDeps.services.backendSentry.captureException(error, {
        context: "search:session-rebuild",
      });
      throw error;
    }
  }
  let rebuildingBlock: MemorySearchSession | undefined;
  const fresh = () =>
    executeFreshSearch(context, options, effectiveDeps, {
      rebuildingBlock,
      extendingSession,
      rebuilding,
      writer,
      baseline,
      searchSessionListExists,
      lookupMs: Date.now() - flowStartedAt,
    });
  if (
    rebuilding &&
    rerankSessionKey &&
    input.searchSessionId &&
    writer?.valid()
  ) {
    // Publish the requested handle before starting retrieval so concurrent
    // offsets within this block share its ranking and slice independently.
    const work = Promise.resolve().then(fresh);
    const promise = work.then(() => {
      if (rebuildingBlock?.state.status === "ready")
        return rebuildingBlock.state.payload;
      throw new Error("The rebuilt search block could not be retained");
    });
    rebuildingBlock = searchSessionStore.put(
      userId,
      rerankSessionKey,
      { status: "building", promise },
      input.searchSessionId,
    );
    const building = rebuildingBlock;
    void promise.catch((error: unknown) => {
      searchSessionStore.delete(building);
      effectiveDeps.services.backendSentry.captureException(error, {
        context: "search:session-block-rebuild",
      });
    });
    return work;
  }
  if (!extendingSession) {
    const output = await fresh();
    if (rebuiltEntry && writer?.valid()) {
      // The requested offset lies beyond the retained candidate pool.
      // Preserve the rebuilt handle while serving that page via retrieval.
      return {
        ...output,
        meta: {
          ...output.meta,
          searchSessionRebuilt: true,
          searchSessionId: rebuiltEntry.id,
          searchSessionExpiresAt: new Date(
            rebuiltEntry.expiresAt,
          ).toISOString(),
        },
      };
    }
    return output;
  }
  const builds = extendingSession.entry.blockBuilds;
  let pending = builds.get(candidateBlockStart);
  while (pending) {
    await pending;
    const output = await outputFromRankedBlock(extendingSession);
    if (output && writer?.valid()) {
      reportSession("memory");
      return output;
    }
    pending = builds.get(candidateBlockStart);
  }
  const work = fresh();
  const published = work.then(() => undefined);
  builds.set(candidateBlockStart, published);
  void published.catch(() => undefined);
  try {
    return await work;
  } finally {
    if (builds.get(candidateBlockStart) === published)
      builds.delete(candidateBlockStart);
  }
}
