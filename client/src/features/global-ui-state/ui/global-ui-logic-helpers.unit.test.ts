// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { JSONContent } from "@tiptap/core";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { SaveInsufficientCreditsError } from "@app/common/features/entitlements/save-insufficient-credits-error";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { PublicUserProfile } from "@app/common/features/users/cloud-functions/types";
import {
  buildPageEntity,
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

type NoteSaveRequest = {
  annotationId: string;
  unsavedReferences: Array<{ clientReferenceId: string; entity: unknown }>;
};

function buildNote(text: string): JSONContent {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

describe("global UI Logic helpers", () => {
  it("sends the unsaved current page as the source reference of a note save", async () => {
    const saveRequests: NoteSaveRequest[] = [];
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: {
        pageInteractions: {
          saveAnnotationWithRelationships: async (request: NoteSaveRequest) => {
            saveRequests.push(request);
            return { entities: [] };
          },
        },
      },
    });
    globalLogic.addContentEntitiesToCache([
      { ...buildPageEntity("page-1"), unsaved: true } as ContentEntity,
    ]);
    globalLogic.setCurrentContentEntity("page-1");

    await globalLogic.saveNoteToPage(buildNote("A note"), "page-1", "note-1");

    expect(saveRequests).toHaveLength(1);
    expect(saveRequests[0]?.unsavedReferences).toEqual([
      {
        clientReferenceId: "page-1",
        entity: expect.not.objectContaining({ unsaved: true }),
      },
    ]);
    expect(saveRequests[0]?.unsavedReferences[0]?.entity).toMatchObject({
      id: "page-1",
      type: "web",
    });
  });

  it("sends no source reference for a saved current page", async () => {
    const saveRequests: NoteSaveRequest[] = [];
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: {
        pageInteractions: {
          saveAnnotationWithRelationships: async (request: NoteSaveRequest) => {
            saveRequests.push(request);
            return { entities: [] };
          },
        },
      },
    });
    globalLogic.addContentEntitiesToCache([buildPageEntity("page-1")]);
    globalLogic.setCurrentContentEntity("page-1");

    await globalLogic.saveNoteToPage(buildNote("A note"), "page-1", "note-1");

    expect(saveRequests[0]?.unsavedReferences).toEqual([]);
  });

  it("shows the out-of-credits overlay when a save fails for missing credits", async () => {
    const { globalLogic } = await setupGlobalUILogicTest({
      remote: {
        pageInteractions: {
          saveContentEntity: async () => {
            throw new SaveInsufficientCreditsError();
          },
        },
      },
    });

    await expect(
      globalLogic.saveUnsavedContentEntity({
        ...buildPageEntity("page-1"),
        unsaved: true,
      } as ContentEntity),
    ).rejects.toThrow();

    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toMatchObject({
      type: "out-of-credits",
    });
  });

  it("shows no overlay when a save fails for another reason", async () => {
    const { globalLogic } = await setupGlobalUILogicTest({
      remote: {
        pageInteractions: {
          saveContentEntity: async () => {
            throw Object.assign(new Error("Refused"), { errorCode: 42 });
          },
        },
      },
    });

    await expect(
      globalLogic.saveUnsavedContentEntity({
        ...buildPageEntity("page-1"),
        unsaved: true,
      } as ContentEntity),
    ).rejects.toThrow("Refused");

    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toBeNull();
  });

  it("gives the reader methods that change the global cache and overlays", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    const profile = {
      userId: "user-2",
      name: "Other reader",
    } as unknown as PublicUserProfile;

    globalLogic.reader.addContentEntitiesToCache([buildPageEntity("page-1")]);
    globalLogic.reader.cachePublicUserProfiles([profile]);
    globalLogic.reader.cachePublicUserProfile({
      ...profile,
      userId: "user-3",
    });

    expect(globalLogic.reader.state.contentEntities["page-1"]).toMatchObject({
      id: "page-1",
    });
    expect(
      Object.keys(globalLogic.state.publicUserProfilesById).sort(),
    ).toEqual(["user-2", "user-3"]);
    expect(globalLogic.reader.getDefaultHighlightColor()).toBeUndefined();

    globalLogic.showFullScreenOverlay("add-credits");
    vi.useFakeTimers();
    try {
      globalLogic.reader.hideFullScreenOverlay();
      vi.runAllTimers();
    } finally {
      vi.useRealTimers();
    }
    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toBeNull();
  });

  it("applies an onboarding path change of the signed-in user", async () => {
    const onboardingEvents = new EventEmitter<unknown>();
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remoteEvents: { onboarding: onboardingEvents },
    });
    const onboardingPath = {
      status: "completed",
    } as unknown as OnboardingPathDoc;

    onboardingEvents.emitDetached({
      type: "onboardingPathChanged",
      userId: "user-1",
      onboardingPath: null,
    });
    await vi.waitFor(() => {
      expect(globalLogic.state.user?.onboardingPath).toBeUndefined();
    });

    onboardingEvents.emitDetached({
      type: "onboardingPathChanged",
      userId: "user-1",
      onboardingPath,
    });
    await vi.waitFor(() => {
      expect(globalLogic.state.user?.onboardingPath).toEqual(onboardingPath);
    });
  });

  it("asks the background for note ids in the page helper mode", async () => {
    const { globalLogic } = await setupGlobalUILogicTest({
      pageHelperMode: true,
      remote: {
        pageInteractions: {
          generateContentId: async () => "helper-id",
        },
      },
    });

    await expect(globalLogic.generateContentId("annotation")).resolves.toBe(
      "helper-id",
    );
    await expect(globalLogic.generateContentId("image")).resolves.toBe(
      "helper-id",
    );
  });
});
