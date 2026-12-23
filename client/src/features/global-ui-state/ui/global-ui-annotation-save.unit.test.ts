// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { JSONContent } from "@tiptap/core";
import type { AnnotationEntity } from "@app/common/features/page-interactions/types";
import {
  buildAnnotationEntity,
  buildPageEntity,
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";
import type { UnsavedAnnotationSaveEntry } from "./annotation-save-types";

type SaveRequest = {
  annotationId: string;
  annotationMetadata: { content: JSONContent; private?: boolean };
  isUpdate: boolean;
};

function buildNote(text: string): JSONContent {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

function getNoteText(request: SaveRequest): string | undefined {
  return ["First text", "Second text", "Third text"].find((text) =>
    JSON.stringify(request.annotationMetadata.content).includes(text),
  );
}

function buildStoredEntry(
  annotationId: string,
  text: string,
): UnsavedAnnotationSaveEntry {
  return {
    annotationId,
    targetContentId: "page-1",
    noteEntity: {
      ...buildAnnotationEntity(annotationId, text, {
        content: buildNote(text),
      }),
      unsaved: true,
      localSaveFailed: true,
    },
    relatedContentIds: [],
    unsavedReferences: [],
    tag_ids: [],
    isUpdate: false,
    savedAt: 1,
  };
}

async function setupAnnotationSaveTest(params: {
  save?: (request: SaveRequest) => Promise<unknown>;
  stored?: UnsavedAnnotationSaveEntry[];
  extraPageInteractions?: Record<string, (...args: never[]) => unknown>;
}) {
  let stored = params.stored ?? [];
  const saveRequests: SaveRequest[] = [];
  const harness = await setupGlobalUILogicTest({
    initialUser: buildTestUser(),
    remote: {
      pageInteractions: {
        saveAnnotationWithRelationships: async (request: SaveRequest) => {
          saveRequests.push(request);
          return (await params.save?.(request)) ?? { entities: [] };
        },
        ...params.extraPageInteractions,
      },
      globalUI: {
        getUnsavedAnnotationSaves: async () =>
          stored.length > 0 ? { entries: stored } : null,
        setUnsavedAnnotationSaves: async (value: {
          entries: UnsavedAnnotationSaveEntry[];
        }) => {
          stored = value.entries;
        },
        clearUnsavedAnnotationSaves: async () => {
          stored = [];
        },
      },
    },
  });
  harness.globalLogic.addContentEntitiesToCache([buildPageEntity("page-1")]);
  const errors: string[] = [];
  harness.globalLogic.events.listen((event) => {
    if (event.type === "showError") errors.push(event.message);
  });
  return {
    ...harness,
    saveRequests,
    errors,
    getStored: () => stored,
  };
}

describe("global UI annotation save", () => {
  it("saves a new note through the background and caches it under its page", async () => {
    const { globalLogic, saveRequests } = await setupAnnotationSaveTest({});

    const noteId = await globalLogic.saveNoteToPage(
      buildNote("A new note"),
      "page-1",
      "note-1",
    );

    expect(noteId).toBeUndefined();
    expect(saveRequests).toHaveLength(1);
    expect(saveRequests[0]).toMatchObject({
      annotationId: "note-1",
      isUpdate: false,
    });
    expect(globalLogic.state.contentEntities["note-1"]).toMatchObject({
      type: "annotation",
      unsaved: false,
    });
    expect(
      globalLogic.state.referencesByContentEntityId["page-1"]?.contentEntityIds,
    ).toMatchObject([{ id: "note-1" }]);
  });

  it("keeps an unsaved local copy when the save fails", async () => {
    const { globalLogic, errors, getStored } = await setupAnnotationSaveTest({
      save: async () => {
        throw new Error("Network is down");
      },
    });

    const noteId = await globalLogic.saveNoteToPage(
      buildNote("A note that fails"),
      "page-1",
      "note-1",
    );

    expect(noteId).toBe("note-1");
    expect(globalLogic.state.contentEntities["note-1"]).toMatchObject({
      unsaved: true,
      localSaveFailed: true,
    });
    expect(getStored().map((entry) => entry.annotationId)).toEqual(["note-1"]);
    expect(errors).toEqual([
      "There was an issue saving your note. We saved it to local storage so you can retry",
    ]);
  });

  it("queues a second save of the same note and sends only the latest one", async () => {
    let releaseFirst: () => void = () => {};
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let calls = 0;
    const { globalLogic, saveRequests } = await setupAnnotationSaveTest({
      save: async () => {
        calls += 1;
        if (calls === 1) await firstGate;
      },
    });

    const first = globalLogic.saveNoteToPage(
      buildNote("First text"),
      "page-1",
      "note-1",
    );
    await vi.waitFor(() => {
      expect(saveRequests).toHaveLength(1);
    });
    const second = globalLogic.saveNoteToPage(
      buildNote("Second text"),
      "page-1",
      "note-1",
      true,
    );
    const third = globalLogic.saveNoteToPage(
      buildNote("Third text"),
      "page-1",
      "note-1",
      true,
    );
    await expect(second).resolves.toBe("note-1");

    releaseFirst();
    await expect(first).resolves.toBeUndefined();
    await expect(third).resolves.toBeUndefined();

    expect(saveRequests.map(getNoteText)).toEqual(["First text", "Third text"]);
    expect(saveRequests[1]?.isUpdate).toBe(true);
  });

  it("retries the stored unsaved saves and keeps the ones that fail", async () => {
    const { globalLogic, saveRequests, getStored } =
      await setupAnnotationSaveTest({
        stored: [
          buildStoredEntry("note-1", "Retry works"),
          buildStoredEntry("note-2", "Retry fails"),
        ],
        save: async (request) => {
          if (request.annotationId === "note-2") {
            throw new Error("Still offline");
          }
        },
      });
    globalLogic.addContentEntitiesToCache([
      buildAnnotationEntity("note-1", "Retry works"),
    ]);

    const result = await globalLogic.retryUnsavedAnnotationSaves();

    expect(result).toEqual({ succeeded: ["note-1"], failed: ["note-2"] });
    expect(saveRequests.map((request) => request.annotationId)).toEqual([
      "note-1",
      "note-2",
    ]);
    expect(getStored().map((entry) => entry.annotationId)).toEqual(["note-2"]);

    await expect(
      globalLogic.retryUnsavedAnnotationSaves(["note-9"]),
    ).resolves.toEqual({ succeeded: [], failed: [] });
  });

  it("restores the stored unsaved notes into the cache", async () => {
    const { globalLogic } = await setupAnnotationSaveTest({
      stored: [buildStoredEntry("note-1", "Saved locally")],
    });

    await globalLogic.loadUnsavedAnnotationSavesFromLocalStorage();

    expect(globalLogic.state.contentEntities["note-1"]).toMatchObject({
      type: "annotation",
      unsaved: true,
    });
    expect(
      globalLogic.state.referencesByContentEntityId["page-1"]?.contentEntityIds,
    ).toMatchObject([{ id: "note-1" }]);
  });

  it("sets a note private and rolls back when the background refuses", async () => {
    const privacyRequests: unknown[] = [];
    let refuse = false;
    const { globalLogic, errors } = await setupAnnotationSaveTest({
      extraPageInteractions: {
        setAnnotationPrivate: async (request: unknown) => {
          privacyRequests.push(request);
          if (refuse) throw new Error("Not allowed");
        },
      },
    });
    globalLogic.addContentEntitiesToCache([
      buildAnnotationEntity("note-1", "A note"),
    ]);

    await globalLogic.setNotePrivate("note-1", true);
    expect(
      (globalLogic.state.contentEntities["note-1"] as AnnotationEntity).private,
    ).toBe(true);

    refuse = true;
    await expect(globalLogic.setNotePrivate("note-1", false)).rejects.toThrow(
      "Not allowed",
    );

    expect(
      (globalLogic.state.contentEntities["note-1"] as AnnotationEntity).private,
    ).toBe(true);
    expect(privacyRequests).toHaveLength(2);
    expect(errors).toEqual(["Error saving note privacy: Not allowed"]);
    await expect(globalLogic.setNotePrivate("missing", true)).rejects.toThrow(
      "Note not found",
    );
  });

  it("deletes a note from the cache and restores it when the delete fails", async () => {
    let refuse = false;
    const deleted: unknown[] = [];
    const { globalLogic, errors } = await setupAnnotationSaveTest({
      extraPageInteractions: {
        deleteAnnotation: async (request: unknown) => {
          deleted.push(request);
          if (refuse) throw new Error("Delete refused");
        },
      },
    });
    const note = buildAnnotationEntity("note-1", "A note");
    globalLogic.addContentEntitiesAndReferencesToCache({
      entities: [note],
      referencesByContentEntityId: {
        "page-1": { contentEntityIds: [{ id: note.id }], tagIds: [] },
      },
    });

    await globalLogic.deleteAnnotation("note-1");
    expect(deleted).toEqual([{ annotationContentId: "note-1" }]);
    expect(globalLogic.state.contentEntities["note-1"]).toBeUndefined();
    expect(
      globalLogic.state.referencesByContentEntityId["page-1"]?.contentEntityIds,
    ).toEqual([]);

    globalLogic.addContentEntitiesAndReferencesToCache({
      entities: [note],
      referencesByContentEntityId: {
        "page-1": { contentEntityIds: [{ id: note.id }], tagIds: [] },
      },
    });
    refuse = true;
    await globalLogic.deleteAnnotation("note-1");

    expect(globalLogic.state.contentEntities["note-1"]).toBeDefined();
    expect(
      globalLogic.state.referencesByContentEntityId["page-1"]?.contentEntityIds,
    ).toMatchObject([{ id: "note-1" }]);
    expect(errors).toEqual(["Error deleting note: Delete refused"]);
  });
});
