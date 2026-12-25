import { Cause, Effect, Exit } from "effect";
import type { SearchContentRawOutput } from "@app/common/features/cloud-functions/services/types";
import type {
  SearchSessionRankedList,
  SearchSessionWriter,
} from "./search-session-store";
import type {
  SearchFlowOptions,
  SearchFlowContext,
} from "./prepare-search-flow";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { readEffect } from "../../core/utils/read-effect";
import { outputFromSession } from "./search-session-pages";
import { sessionView } from "./search-session-view";
import { rebuildSearchSessionPayload } from "./rebuild-search-session";
import {
  SearchSessionBuildStoppedError,
  rebuildSharedSearchSession,
  waitForSearchSession,
  wasStopped,
} from "./search-session-build";
import { executeFreshSearch } from "./execute-fresh-search";
import {
  applySharedSearch,
  collectSearchEffects,
} from "./shared-search-execution";
import {
  startSharedWork,
  waitForSharedWork,
  withRequestSignal,
} from "./shared-work";
import type { MemorySearchSession, SearchFlowOutput } from "./types";

/** Answers a request from its session, or searches again. */
export const executeSearchFlow = Effect.fnUntraced(function* (
  context: SearchFlowContext,
  options: SearchFlowOptions,
  effectiveDeps: FunctionHandlerDeps,
  writer?: SearchSessionWriter,
): Effect.fn.Return<SearchFlowOutput, unknown> {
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
  const findEntry = () =>
    key && input.reuseSearchSession !== false
      ? input.searchSessionId
        ? searchSessionStore.get(userId, input.searchSessionId, key)
        : searchSessionStore.findLatest(userId, key)
      : undefined;
  let session: SearchSessionRankedList | undefined;
  // A build that stopped leaves the store, so look for the next session.
  let entry = findEntry();
  while (entry && !session) {
    const payload = yield* waitForSearchSession(entry).pipe(
      Effect.catch((error) =>
        error instanceof SearchSessionBuildStoppedError
          ? Effect.succeed(undefined)
          : Effect.fail(error),
      ),
    );
    if (payload) session = { entry, payload };
    else entry = findEntry();
  }
  if (session) {
    if (!listener.configured) {
      const marker = yield* readEffect(() =>
        effectiveDeps.storage.search.getUserLibraryChangeMarker(userId),
      );
      searchSessionStore.observeLibraryMarker(userId, marker);
    }
    if (
      (!listener.configured &&
        session.payload.libraryChangeMarker !==
          searchSessionStore.libraryMarker(userId)) ||
      !searchSessionStore.isCurrent(session.entry)
    ) {
      searchSessionStore.delete(session.entry);
      session = undefined;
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
  const outputFromRankedBlock = Effect.fnUntraced(function* (
    session: SearchSessionRankedList,
  ): Effect.fn.Return<SearchContentRawOutput | undefined, unknown> {
    const payload =
      candidateBlockStart === session.payload.rerankedBlock?.start
        ? session.payload
        : session.payload.followingBlocks?.[candidateBlockStart];
    const block = payload?.rerankedBlock;
    if (!payload || !block) return undefined;
    const localOffset = requestedOffset - candidateBlockStart;
    const output = yield* outputFromSession({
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
        hasMore:
          !consumed ||
          (!block.endsList && block.candidateIds.length === blockWidth),
        nextOffset: consumed
          ? candidateBlockStart + block.candidateIds.length
          : requestedOffset + requestedLimit,
      },
    };
  });
  if (rankedSession) {
    const version = rankedSession.entry.filteredViews;
    const output = yield* outputFromRankedBlock(rankedSession);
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
  const outputFromList = Effect.fnUntraced(function* (
    list: SearchSessionRankedList,
  ): Effect.fn.Return<SearchContentRawOutput | undefined, unknown> {
    if (!searchSessionBaseInput) return;
    const view = yield* sessionView({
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
    return yield* outputFromSession({
      input,
      deps: effectiveDeps,
      session: list,
      ids: view.ids,
      offset: requestedOffset,
      limit: requestedLimit,
      compactCards,
      onBuild: options.onSearchSessionBuild,
    });
  });
  const reportFailure = (context: string) => (error: unknown) => {
    effectiveDeps.services.backendSentry.captureException(error, { context });
  };
  if (session && searchSessionBaseInput) {
    const version = session.entry.filteredViews;
    const output = yield* outputFromList(session);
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
    const rebuilt = yield* rebuildSharedSearchSession({
      store: searchSessionStore,
      userId,
      key,
      id: input.searchSessionId,
      execute: (build, signal) =>
        rebuildSearchSessionPayload({
          context,
          deps: withRequestSignal(effectiveDeps, signal),
          searchSessionBaseInput,
          baseline,
        }).pipe(
          Effect.tap((payload) => Effect.sync(() => build.complete(payload))),
        ),
      onFailure: reportFailure("search:session-rebuild"),
    });
    rebuiltEntry = rebuilt.session;
    const output = yield* outputFromList({
      entry: rebuilt.session,
      payload: rebuilt.result,
    }).pipe(
      Effect.onExit((exit) =>
        Effect.sync(() => {
          if (Exit.isSuccess(exit) || wasStopped(exit)) return;
          searchSessionStore.delete(rebuilt.session);
          reportFailure("search:session-rebuild")(Cause.squash(exit.cause));
        }),
      ),
    );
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
  }
  const freshSession = {
    extendingSession,
    rebuilding,
    writer,
    baseline,
    searchSessionListExists,
    lookupMs: Date.now() - flowStartedAt,
  };
  const fresh = () =>
    executeFreshSearch(context, options, effectiveDeps, freshSession);
  /** Ranks a block for every request that waits for it. */
  const executeSharedBlock = (
    signal: AbortSignal,
    rebuildingBlock?: MemorySearchSession,
  ) => {
    const shared = collectSearchEffects(options);
    // The block can outlive this request, so it has its own writer.
    const blockWriter = searchSessionStore.beginWrite(userId, signal);
    return executeFreshSearch(
      context,
      shared.options,
      withRequestSignal(effectiveDeps, signal),
      { ...freshSession, writer: blockWriter, rebuildingBlock },
    ).pipe(
      Effect.map(shared.toShared),
      Effect.ensuring(Effect.sync(blockWriter.finish)),
    );
  };
  if (
    rebuilding &&
    rerankSessionKey &&
    input.searchSessionId &&
    writer?.valid()
  ) {
    const reportBlockFailure = reportFailure("search:session-block-rebuild");
    // Publish the requested handle before starting retrieval so concurrent
    // offsets within this block share its ranking and slice independently.
    const { result } = yield* rebuildSharedSearchSession({
      store: searchSessionStore,
      userId,
      key: rerankSessionKey,
      id: input.searchSessionId,
      execute: (build, signal) =>
        executeSharedBlock(signal, build.session).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              const { state } = build.session;
              if (state.status === "ready") build.complete(state.payload);
              else {
                const error = new Error(
                  "The rebuilt search block could not be retained",
                );
                build.fail(error);
                reportBlockFailure(error);
              }
            }),
          ),
        ),
      onFailure: reportBlockFailure,
    });
    return applySharedSearch(result, options);
  }
  if (!extendingSession) {
    const output = yield* fresh();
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
  for (
    let pending = builds.get(candidateBlockStart);
    pending;
    pending = builds.get(candidateBlockStart)
  ) {
    const block = pending;
    yield* waitForSharedWork(() => block);
    const output = yield* outputFromRankedBlock(extendingSession);
    if (output && writer?.valid()) {
      reportSession("memory");
      return output;
    }
  }
  // A change that ended this write also ends the write of the block. A new
  // writer would not know about it.
  if (!writer?.valid()) return yield* fresh();
  const result = yield* waitForSharedWork(() => {
    const work = startSharedWork({
      execute: (signal) => executeSharedBlock(signal),
      onEnd: () => {
        if (builds.get(candidateBlockStart) === work)
          builds.delete(candidateBlockStart);
      },
    });
    builds.set(candidateBlockStart, work);
    return work;
  });
  return applySharedSearch(result, options);
});
