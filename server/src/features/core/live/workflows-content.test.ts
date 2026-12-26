import { Effect } from "effect";
import { describe, expect, test, vi } from "vitest";
import type { ImagesStorageInterface } from "~/features/images/storage/types";
import type { FunctionHandlerDeps } from "../handlers/types";
import { runBoundaryEffect } from "../utils/boundary-effect";
import { createTestWorkOwnership } from "../tests/test-work-ownership";
import { createFakeBackend } from "./test-fake-backend";

const contentId = "6f1f4a8e-3f55-4c0e-8f0a-2b7a5d1c9e11";
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

type PageInteractions = FunctionHandlerDeps["pageInteractionsRuntimeWorkflow"];

/** Replaces operations of the request, as another workflow set can do. */
function withPageInteractions(
  request: FunctionHandlerDeps,
  overrides: Partial<PageInteractions>,
): FunctionHandlerDeps {
  return {
    ...request,
    pageInteractionsRuntimeWorkflow: {
      ...request.pageInteractionsRuntimeWorkflow,
      ...overrides,
    },
  };
}

describe("content save workflow", () => {
  test("indexes a saved entity as an internal call of the same user", async () => {
    const backend = createFakeBackend({
      services: { edgeRuntime: { getWaitUntil: () => undefined } },
      storage: { pageInteractions: { contentEntityExists: async () => true } },
    });
    const indexContent = vi.fn(async () => ({ success: true }));
    const tracked: Array<Promise<unknown>> = [];
    const request = withPageInteractions(
      backend.request({
        backgroundTaskTracker: {
          track: ({ promise }) => tracked.push(promise),
        },
      }),
      {
        indexContent:
          indexContent as unknown as PageInteractions["indexContent"],
      },
    );

    backend.workflows.pageInteractionsRuntimeWorkflow.scheduleDirectIndexContentInvocation(
      { deps: request, contentEntityId: contentId, contentType: "web" },
    );
    await Promise.all(tracked);

    expect(tracked).toHaveLength(1);
    expect(indexContent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        entity_id: contentId,
        type: "web",
        user_id: "user-1",
      }),
      expect.objectContaining({ isServiceRequest: true, userId: "user-1" }),
    );
  });

  test("a receipt returns before the save and keeps the request of the save", async () => {
    const waitUntil = vi.fn();
    const backend = createFakeBackend({
      services: {
        edgeRuntime: { getWaitUntil: () => waitUntil },
        workOwnership: createTestWorkOwnership(),
      },
    });
    const createContentProcessingRequest = vi.fn(async () => ({
      id: "request-1",
      retried: false,
    }));
    const base = backend.request();
    const request = withPageInteractions(base, {
      contentProcessing: {
        ...base.pageInteractionsRuntimeWorkflow.contentProcessing,
        createContentProcessingRequest:
          createContentProcessingRequest as unknown as PageInteractions["contentProcessing"]["createContentProcessingRequest"],
      },
    });
    const pendingSave = new Promise<never>(() => {});
    const save = vi.fn(() => pendingSave);
    const payload = { data: { type: "web", url: "https://example.com" } };

    const receipt =
      await backend.workflows.pageInteractionsRuntimeWorkflow.saveContentEntityReceipt(
        payload as Parameters<PageInteractions["saveContentEntityReceipt"]>[0],
        request,
        save,
      );

    expect(receipt).toEqual({ ok: true, processingRequestId: "request-1" });
    expect(createContentProcessingRequest).toHaveBeenCalledWith(
      expect.objectContaining({ payload, deps: request }),
    );
    expect(save).toHaveBeenCalledWith({
      payload,
      processingRequestId: "request-1",
      deps: request,
    });
    expect(waitUntil).toHaveBeenCalledWith(pendingSave);
  });

  test("charges a PDF library save by its page count", async () => {
    const saveUserLibraryEntry = vi.fn(async () => ({
      libraryId: "library-1",
      isNew: true,
    }));
    const { workflows } = createFakeBackend({
      storage: {
        pageInteractions: {
          getStoredContentEntity: async () => ({
            type: "pdf",
            user_id: "user-1",
            metadata: { page_count: 12 },
          }),
          saveUserLibraryEntry,
        },
      },
    });

    await runBoundaryEffect(
      workflows.pageInteractionsRuntimeWorkflow.saveUserLibraryEntry({
        input: { contentEntityId: contentId },
        userId: "user-1",
        isOpenThroughShare: () => Effect.succeed(false),
        syncSearchContentUserIds: () => Effect.void,
        syncSocialTargets: async () => {},
      }),
    );

    const chargeMicros =
      await workflows.contentBillingWorkflow.resolveLibrarySaveChargeMicros({
        userId: "user-1",
        contentType: "pdf",
        pdfPageCount: 12,
      });
    expect(chargeMicros).toBeGreaterThan(0);
    expect(saveUserLibraryEntry).toHaveBeenCalledWith({
      userId: "user-1",
      contentEntityId: contentId,
      chargeMicros,
    });
  });

  test("uses the public origin of the instance for signed URLs", () => {
    vi.stubEnv("MEMEX_PUBLIC_ORIGIN", " https://memex.example ");
    vi.stubEnv("MEMEX_PUBLIC_API_URL", "");
    vi.stubEnv("SITE_URL", "https://site.example");
    const { workflows } = createFakeBackend();
    vi.unstubAllEnvs();

    expect(
      workflows.pageInteractionsRuntimeWorkflow.signedStorageUrlConfig,
    ).toEqual({
      instanceOrigin: "https://memex.example",
      configuredPublicUrl: "https://site.example",
    });
  });
});

describe("workflows that save through the request", () => {
  function createSaveRequest(backend: ReturnType<typeof createFakeBackend>) {
    const request = backend.request();
    const saveContentEntity = vi.fn(async (input: { data: object }) => ({
      entity: { ...input.data, contentEntityId: contentId },
    }));
    return {
      saveContentEntity,
      request: {
        ...request,
        sharingRuntimeWorkflow: {
          ...request.sharingRuntimeWorkflow,
          saveContentEntity:
            saveContentEntity as unknown as FunctionHandlerDeps["sharingRuntimeWorkflow"]["saveContentEntity"],
        },
      } satisfies FunctionHandlerDeps,
    };
  }

  test("saves a LinkedIn post by its URL", async () => {
    const backend = createFakeBackend();
    const { request, saveContentEntity } = createSaveRequest(backend);
    const url = "https://www.linkedin.com/feed/update/urn:li:activity:1/";

    await backend.workflows.linkedInWorkflow.savePost({
      url,
      waitForIndexing: true,
      deps: request,
    });

    expect(saveContentEntity).toHaveBeenCalledExactlyOnceWith(
      { data: { type: "linkedin", url }, waitForIndexing: true },
      request,
    );
  });

  test("keeps an uploaded image when its save fails and then updates its search access", async () => {
    const steps: unknown[] = [];
    const imageUploadStorage: ImagesStorageInterface = {
      uploadImageAsset: async ({ storagePath }) => {
        steps.push(["upload", storagePath]);
      },
      createSignedImageUploadUrl: async () => ({ signedUrl: "", token: "" }),
      getTransformedImageUrl: () => "http://storage.test/image",
      downloadImageAssetEffect: () => Effect.succeed(null),
      getContentEntity: async () => null,
      upsertContentEntity: async ({ id, userId }) => {
        steps.push(["entity", id, userId]);
      },
      upsertUserContentEntity: async ({ id, userId }) => {
        steps.push(["library", id, userId]);
      },
    };
    const backend = createFakeBackend({
      services: { logger: { error: () => {} } },
      options: { imageUploadStorage },
    });
    const { request, saveContentEntity } = createSaveRequest(backend);
    saveContentEntity.mockRejectedValue(new Error("Save failed"));

    await backend.workflows.uploadImageWorkflow(
      { id: contentId, mimeType: "image/png", bytesBase64: png },
      {
        ...request,
        searchWorkflow: {
          ...request.searchWorkflow,
          syncSearchContentUserIds: (input) =>
            Effect.sync(() => {
              steps.push(["search access", input.contentId]);
            }),
        },
      },
    );

    expect(saveContentEntity).toHaveBeenCalledExactlyOnceWith(
      { data: expect.objectContaining({ id: contentId, type: "image" }) },
      expect.objectContaining({ userId: "user-1" }),
    );
    expect(steps).toEqual([
      ["upload", `images/user-1/${contentId}`],
      ["entity", contentId, "user-1"],
      ["library", contentId, "user-1"],
      ["search access", contentId],
    ]);
  });
});

describe("X workflows", () => {
  test("reads a profile with the X keys of the requesting user", async () => {
    const fetchProfile = vi.fn(() =>
      Effect.succeed({ id: "42", username: "memexgarden", name: "Memex" }),
    );
    const backend = createFakeBackend({
      services: {
        twitter: { fetchPublicXUserProfileByUsername: fetchProfile },
      },
      storage: {
        twitterCredentials: {
          getCredentialsForDispatch: async (userId: string) =>
            userId === "user-with-keys"
              ? {
                  status: { configured: true, valid: true },
                  credentials: { bearerToken: "own-token" },
                }
              : { status: { configured: false } },
        },
      },
    });
    const { getTwitterProfileData } = backend.workflows.socialSaveWorkflow;

    await runBoundaryEffect(
      getTwitterProfileData(
        "memexgarden",
        backend.request({ userId: "user-with-keys" }),
      ),
    );
    await runBoundaryEffect(
      getTwitterProfileData("memexgarden", backend.request()),
    );

    expect(fetchProfile.mock.calls).toEqual([
      ["memexgarden", { bearerToken: "own-token" }],
      ["memexgarden", { provider: undefined }],
    ]);
  });

  test("stops the like listener of the request before the keys change", async () => {
    const steps: string[] = [];
    const backend = createFakeBackend({
      storage: {
        twitterCredentials: {
          removeCredentials: async (userId: string) => {
            steps.push(`delete keys ${userId}`);
          },
          getCredentialStatus: async () => ({ configured: false }),
        },
      },
    });
    const request = backend.request({
      createXOwnKeysSyncWorkflow: () => ({
        beforeOwnKeysChange: async (userId) => {
          steps.push(`stop ${userId}`);
        },
        afterOwnKeysChange: async (userId) => {
          steps.push(`start ${userId}`);
        },
      }),
    });

    await backend.workflows.twitterWorkflow.manageXDeveloperCredentials(
      { action: "remove" },
      request,
    );

    expect(steps).toEqual([
      "stop user-1",
      "delete keys user-1",
      "start user-1",
    ]);
  });

  test("refuses to read X keys without a user", async () => {
    const backend = createFakeBackend();

    await expect(
      backend.workflows.twitterWorkflow.manageXDeveloperCredentials(
        { action: "get" },
        backend.request({ userId: null }),
      ),
    ).rejects.toThrow("Authentication is required");
  });
});

describe("view workflows", () => {
  test("sends the invites of a shared view through the request", async () => {
    const backend = createFakeBackend({
      storage: {
        views: {
          getViewById: () =>
            Effect.succeed({ id: "view-1", user_id: "user-1" }),
        },
        sharing: {
          createSharedResource: async () => ({
            id: "shared-1",
            access_mode: "granted",
          }),
        },
      },
    });
    const sendSharedResourceInvites = vi.fn(async () => {});
    const base = backend.request();
    const request: FunctionHandlerDeps = {
      ...base,
      sharingRuntimeWorkflow: {
        ...base.sharingRuntimeWorkflow,
        sendSharedResourceInvites,
      },
    };

    await runBoundaryEffect(
      backend.workflows.viewsWorkflow.shareView(
        {
          viewId: "view-1",
          accessMode: "granted",
          granteeEmails: [" Reader@Example.com "],
        },
        request,
      ),
    );

    expect(sendSharedResourceInvites).toHaveBeenCalledExactlyOnceWith({
      sharedResourceId: "shared-1",
      invitedByUserId: "user-1",
      granteeEmails: ["reader@example.com"],
      deps: request,
    });
  });
});

describe("YouTube workflows", () => {
  test("reads a channel through the Services of the request", async () => {
    const backend = createFakeBackend();
    const request = createFakeBackend({
      services: {
        youtubeChannels: {
          fetchChannelInfo: (id: string) =>
            Effect.succeed({ id, title: " Memex " }),
        },
      },
    }).request();

    await expect(
      runBoundaryEffect(
        backend.workflows.youtubeSaveEnrichmentWorkflow.getYoutubeChannelData(
          "channel-1",
          request,
        ),
      ),
    ).resolves.toMatchObject({
      type: "youtubeChannel",
      external_id: "channel-1",
      title: "Memex",
    });
  });
});
