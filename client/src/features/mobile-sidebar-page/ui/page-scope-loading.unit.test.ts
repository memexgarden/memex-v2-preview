import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { runCacheRead } from "@/features/core/utils/cache-read";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  buildPageEntity,
  buildTestUser,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { createPageScope } from "../utils/page-bridge/page-scope";
import {
  findSavedPage,
  loadAuthoritativePageItems,
  loadPageEntity,
} from "./page-scope-loading";
import { createDeferred } from "./test-fixtures/mobile-sidebar-page-harness";

const PAGE_URL = "https://news.example.com/story";
const savedPage = buildPageEntity("saved-page", { url: PAGE_URL });

type PageInfo = Awaited<
  ReturnType<
    Parameters<
      typeof findSavedPage
    >[0]["pageInteractions"]["getContentInfoByExternalId"]
  >
>;
type GlobalLogic = Parameters<typeof loadPageEntity>[0]["globalLogic"];

/** The global state with one listener list, as the real Logic has. */
function setup(options: { isSignedIn: boolean }) {
  const listeners = new Set<() => void>();
  const state = {
    user: options.isSignedIn ? buildTestUser() : null,
    contentEntities: {},
    referencesByContentEntityId: {},
    notesLoadStateByContentEntityId: {} as Record<string, string>,
  };
  const globalLogic = {
    state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    addContentEntitiesToCache: vi.fn(),
    loadNotesForContentId: vi.fn(async () => undefined),
  };
  const abort = new AbortController();
  const lookup = createDeferred<PageInfo>();
  const getContentInfoByExternalId = vi.fn(() => lookup.promise);
  const params = {
    globalLogic: globalLogic as unknown as GlobalLogic,
    pageInteractions: { getContentInfoByExternalId },
    scope: createPageScope({
      documentKey: "document-1",
      pageUrl: PAGE_URL,
      title: "Story",
    }),
  };
  return {
    abort,
    getContentInfoByExternalId,
    globalLogic,
    listeners,
    lookup,
    params,
    state,
    /** Runs the work until the page leaves. */
    run: <Value>(work: Effect.Effect<Value, unknown>) =>
      runCacheRead(work, abort.signal),
  };
}

const pageInfo = (page: ContentEntity | null) => ({ page }) as PageInfo;

describe("loadPageEntity", () => {
  it("stops the wait for the sign-in when the page leaves", async () => {
    const { abort, getContentInfoByExternalId, listeners, params, run } = setup(
      { isSignedIn: false },
    );
    const load = run(loadPageEntity(params));
    expect(listeners.size).toBe(1);
    abort.abort();
    await expect(load).rejects.toBe(abort.signal.reason);
    expect(listeners.size).toBe(0);
    expect(getContentInfoByExternalId).not.toHaveBeenCalled();
  });

  it("does not look up a page that left", async () => {
    const { abort, getContentInfoByExternalId, params, run } = setup({
      isSignedIn: true,
    });
    abort.abort();
    await expect(run(loadPageEntity(params))).rejects.toBe(abort.signal.reason);
    expect(getContentInfoByExternalId).not.toHaveBeenCalled();
  });

  it("does not cache a page that left during the lookup", async () => {
    const {
      abort,
      getContentInfoByExternalId,
      globalLogic,
      lookup,
      params,
      run,
    } = setup({ isSignedIn: true });
    const load = run(loadPageEntity(params));
    await vi.waitFor(() => expect(getContentInfoByExternalId).toBeCalled());
    abort.abort();
    // Also no error for an item of another site.
    lookup.resolve(pageInfo(buildPageEntity("elsewhere")));
    await expect(load).rejects.toBe(abort.signal.reason);
    expect(globalLogic.addContentEntitiesToCache).not.toHaveBeenCalled();
  });
});

describe("findSavedPage", () => {
  it("never returns an item of another site", async () => {
    const find = (page: ContentEntity | null) =>
      Effect.runPromise(
        findSavedPage({
          pageInteractions: {
            getContentInfoByExternalId: async () => pageInfo(page),
          },
          pageUrl: PAGE_URL,
        }),
      );
    await expect(find(savedPage)).resolves.toBe(savedPage);
    await expect(find(buildPageEntity("elsewhere"))).resolves.toBeNull();
  });
});

describe("loadAuthoritativePageItems", () => {
  it("reads the notes again, and stops the wait for another read when the page leaves", async () => {
    const { abort, globalLogic, listeners, params, run, state } = setup({
      isSignedIn: true,
    });
    state.notesLoadStateByContentEntityId["saved-page"] = "running";
    const load = run(
      loadAuthoritativePageItems({ ...params, pageId: "saved-page" }),
    );
    await vi.waitFor(() => expect(listeners.size).toBe(1));
    expect(globalLogic.loadNotesForContentId).toHaveBeenCalledWith(
      "saved-page",
      true,
    );
    abort.abort();
    await expect(load).rejects.toBe(abort.signal.reason);
    expect(listeners.size).toBe(0);
  });
});
