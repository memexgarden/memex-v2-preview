// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { PublicUserProfile } from "@app/common/features/users/handlers/types";
import {
  buildTestUser,
  buildPageEntity,
  setupGlobalUILogicTest,
  setupLoadedGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

describe("shared global reads", () => {
  it("ignores a boot profile that finishes after another user signs in", async () => {
    const first = buildTestUser();
    const second = buildTestUser({ id: crypto.randomUUID() });
    const gate = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const { globalLogic } = await setupLoadedGlobalUILogicTest({
      user: first,
      remote: {
        auth: {
          hydrateCurrentUserProfile: async () => {
            started.resolve();
            await gate.promise;
            return first;
          },
        },
      },
    });
    await started.promise;
    globalLogic.acceptAuthenticatedUser(second);
    gate.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(globalLogic.state.user?.id).toBe(second.id);
  });

  it("keeps an invalidated key out of a late profile batch", async () => {
    const gate = Promise.withResolvers<void>();
    const user = buildTestUser();
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: user,
      remote: {
        pageInteractions: {
          getUserProfilesByIds: async () => {
            await gate.promise;
            return { profilesByUserId: { [user.id]: { userId: user.id } } };
          },
        },
      },
    });
    const read = globalLogic.loadPublicUserProfilesByIds([user.id]);
    globalLogic.clearPublicUserProfileCache(user.id);
    gate.resolve();
    await Promise.allSettled([read]);
    expect(globalLogic.state.publicUserProfilesById).not.toHaveProperty(
      user.id,
    );
  });

  it("releases one viewer of the current profile without cancelling the load", async () => {
    const user = buildTestUser();
    const gate = Promise.withResolvers<PublicUserProfile>();
    let reads = 0;
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: user,
      remote: {
        userProfile: {
          fetchCurrentPublicProfile: async () => {
            reads++;
            return gate.promise;
          },
        },
      },
    });
    const viewer = new AbortController();
    const first = globalLogic.hydrateCurrentUserPublicProfile({
      signal: viewer.signal,
    });
    const second = globalLogic.hydrateCurrentUserPublicProfile();
    viewer.abort();
    const rejected = expect(first).rejects.toBe(viewer.signal.reason);
    gate.resolve({
      userId: user.id,
      name: user.name ?? null,
      bio: null,
      socials: {
        memex: null,
        x_com: null,
        website: null,
        facebook: null,
        reddit: null,
        tiktok: null,
        instagram: null,
        substack: null,
        other: [],
      },
    });
    await rejected;
    expect((await second)?.userId).toBe(user.id);
    expect(reads).toBe(1);
  });

  it("does not apply an obsolete failure after the profile cache is cleared", async () => {
    const gate = Promise.withResolvers<PublicUserProfile>();
    const started = Promise.withResolvers<void>();
    const user = buildTestUser();
    const { globalLogic, capturedErrors } = await setupGlobalUILogicTest({
      initialUser: user,
      remote: {
        userProfile: {
          fetchCurrentPublicProfile: async () => {
            started.resolve();
            return gate.promise;
          },
        },
      },
    });
    const read = globalLogic.hydrateCurrentUserPublicProfile();
    await started.promise;
    globalLogic.clearPublicUserProfileCache();
    gate.reject(new Error());
    await Promise.allSettled([read]);
    expect(globalLogic.state.currentUserPublicProfileLoadState).toBe(
      "pristine",
    );
    expect(capturedErrors).toHaveLength(0);
  });

  it("does not merge references after an account switch and return", async () => {
    const gate = Promise.withResolvers<void>();
    const page = buildPageEntity("Hypertext");
    const user = buildTestUser();
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: user,
      remote: {
        pageInteractions: {
          getReferencedContentForContentId: async () => {
            await gate.promise;
            return { contentEntities: [page], tagEntities: [] };
          },
        },
      },
    });
    const read = globalLogic.hydrateAnnotationReferencesIntoCache([
      crypto.randomUUID(),
    ]);
    globalLogic.setCurrentUser(null);
    globalLogic.acceptAuthenticatedUser(user);
    gate.resolve();
    await Promise.allSettled([read]);
    expect(globalLogic.state.contentEntities).not.toHaveProperty(page.id);
  });
  it("releases one library viewer and retains the shared snapshot for another", async () => {
    const started = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    let reads = 0;
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: {
        libraryResources: {
          listResources: async () => {
            reads++;
            started.resolve();
            await gate.promise;
            return { views: [], tags: [], tagFolders: [] };
          },
        },
      },
    });
    const viewer = new AbortController();
    const first = globalLogic.loadLibraryResourcesIntoGlobalCache({
      signal: viewer.signal,
    });
    const second = globalLogic.loadLibraryResourcesIntoGlobalCache();
    await started.promise;
    viewer.abort();
    const rejected = expect(first).rejects.toBe(viewer.signal.reason);
    gate.resolve();
    await Promise.all([rejected, second]);
    expect(reads).toBe(1);
    expect(globalLogic.plugins.views.state.loadState).toBe("success");
  });

  it("never reuses a loaded library for a different signed-in account", async () => {
    let reads = 0;
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: {
        libraryResources: {
          listResources: async () => {
            reads++;
            return { views: [], tags: [], tagFolders: [] };
          },
        },
      },
    });
    await globalLogic.loadLibraryResourcesIntoGlobalCache();
    globalLogic.acceptAuthenticatedUser(
      buildTestUser({ id: crypto.randomUUID() }),
    );
    await globalLogic.loadLibraryResourcesIntoGlobalCache();
    expect(reads).toBe(2);
  });

  it("releases tag and view requests on sign-out without reporting the interruption", async () => {
    const started = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const { globalLogic, capturedErrors } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: {
        libraryResources: {
          listResources: async () => {
            started.resolve();
            await gate.promise;
            return { views: [], tags: [], tagFolders: [] };
          },
        },
      },
    });
    const reads = Promise.allSettled([
      globalLogic.plugins.tags.loadAllTagsIntoCache(),
      globalLogic.plugins.views.loadViewsIntoCache(),
    ]);
    await started.promise;
    globalLogic.setCurrentUser(null);
    gate.resolve();
    await reads;
    expect(globalLogic.plugins.tags.state.loadState).toBe("pristine");
    expect(globalLogic.plugins.views.state.loadState).toBe("pristine");
    expect(capturedErrors).toHaveLength(0);
  });
});
