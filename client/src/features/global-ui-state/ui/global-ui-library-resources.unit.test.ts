// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { LibraryResourceSnapshot } from "@app/common/features/library-resources/types";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import {
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

function buildTag(id: string, name: string): TagEntity {
  return { id, name, created_at: 1, updated_at: 1 };
}

function buildSnapshot(tags: TagEntity[]): LibraryResourceSnapshot {
  return { views: [], tags, tagFolders: [], tagsIncluded: true };
}

describe("global UI library resources", () => {
  it("loads an empty snapshot without a request when no user is signed in", async () => {
    let listCalls = 0;
    const { globalLogic } = await setupGlobalUILogicTest({
      remote: {
        libraryResources: {
          listResources: async () => {
            listCalls += 1;
            return buildSnapshot([]);
          },
        },
      },
    });

    const snapshot = await globalLogic.loadLibraryResourcesIntoGlobalCache();

    expect(snapshot).toEqual(buildSnapshot([]));
    expect(listCalls).toBe(0);
    expect(globalLogic.plugins.tags.state.loadState).toBe("success");
    expect(globalLogic.plugins.views.state.loadState).toBe("success");
  });

  it("loads the resources of the current user into the tags cache", async () => {
    const requests: unknown[] = [];
    const tag = buildTag("tag-1", "Reading");
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: {
        libraryResources: {
          listResources: async (request: unknown) => {
            requests.push(request);
            return buildSnapshot([tag]);
          },
        },
      },
    });

    const snapshot = await globalLogic.loadLibraryResourcesIntoGlobalCache();

    expect(snapshot.tags).toEqual([tag]);
    expect(requests).toEqual([{ scope: { type: "currentUser" } }]);
    expect(globalLogic.plugins.tags.state.tagEntities).toEqual({
      "tag-1": tag,
    });
    expect(globalLogic.plugins.tags.state.loadState).toBe("success");
  });

  it("shares one load between concurrent calls and skips a loaded cache unless forced", async () => {
    let listCalls = 0;
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: {
        libraryResources: {
          listResources: async () => {
            listCalls += 1;
            return buildSnapshot([buildTag("tag-1", "Reading")]);
          },
        },
      },
    });

    const [first, second] = await Promise.all([
      globalLogic.loadLibraryResourcesIntoGlobalCache(),
      globalLogic.loadLibraryResourcesIntoGlobalCache(),
    ]);
    expect(second).toBe(first);
    expect(listCalls).toBe(1);

    await globalLogic.loadLibraryResourcesIntoGlobalCache();
    expect(listCalls).toBe(1);

    await globalLogic.loadLibraryResourcesIntoGlobalCache({ force: true });
    expect(listCalls).toBe(2);
  });

  it("loads the user resources after an empty signed-out load", async () => {
    let listCalls = 0;
    const { globalLogic } = await setupGlobalUILogicTest({
      remote: {
        libraryResources: {
          listResources: async () => {
            listCalls += 1;
            return buildSnapshot([buildTag("tag-1", "Reading")]);
          },
        },
      },
    });
    await globalLogic.loadLibraryResourcesIntoGlobalCache();
    expect(listCalls).toBe(0);

    globalLogic.acceptAuthenticatedUser(buildTestUser());
    await globalLogic.loadLibraryResourcesIntoGlobalCache();

    expect(listCalls).toBe(1);
    expect(Object.keys(globalLogic.plugins.tags.state.tagEntities)).toEqual([
      "tag-1",
    ]);
  });

  it("reports an error state and an error event when the request fails", async () => {
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: {
        libraryResources: {
          listResources: async () => {
            throw new Error("Library is unavailable");
          },
        },
      },
    });
    const messages: string[] = [];
    globalLogic.events.listen((event) => {
      if (event.type === "showError") messages.push(event.message);
    });

    await expect(
      globalLogic.loadLibraryResourcesIntoGlobalCache(),
    ).rejects.toThrow("Library is unavailable");

    expect(globalLogic.plugins.tags.state.foldersLoadError).toBe(
      "Library is unavailable",
    );
    expect(globalLogic.plugins.views.state.loadState).toBe("error");
    expect(messages).toEqual([
      "Could not load views and tags: Library is unavailable",
    ]);
  });
});
