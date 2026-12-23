// @vitest-environment happy-dom
import { locks } from "node:worker_threads";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import type { JSONContent } from "@tiptap/core";
import type { AnnotationEntity } from "@app/common/features/page-interactions/types";
import { MockWebExtAPIs } from "@/features/app-runtime/utils/web-ext-apis-mock";
import { GlobalUIBackgroundLogic } from "../logic/global-ui-background-logic";
import { GlobalUIStorage } from "../storage/global-ui-storage";
import {
  buildAnnotationEntity,
  buildPageEntity,
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";
import type {
  UnsavedAnnotationSaveEntry,
  UnsavedAnnotationSavesStorage,
} from "./annotation-save-types";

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
        user_id: "user-1",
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
  beforeRead?: () => void;
  holdRead?: () => Promise<void> | undefined;
  stored?: UnsavedAnnotationSaveEntry[];
  extraPageInteractions?: Record<string, (...args: never[]) => unknown>;
}) {
  const { local } = new MockWebExtAPIs().storage;
  const globalUIStorage = new GlobalUIStorage({ storage: local, locks });
  await Effect.runPromise(
    globalUIStorage.setUnsavedAnnotationSaves({ entries: params.stored ?? [] }),
  );
  const { remoteInterface } = new GlobalUIBackgroundLogic({
    globalUIStorage,
  } as never);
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
        getUnsavedAnnotationSaves: async () => {
          params.beforeRead?.();
          const stored = await remoteInterface.getUnsavedAnnotationSaves();
          await params.holdRead?.();
          return stored;
        },
        setUnsavedAnnotationSaves: remoteInterface.setUnsavedAnnotationSaves,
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
    getStored: async () => {
      const key = "memex-unsaved-annotation-saves-v1";
      const stored = (await local.get(key))[key];
      return (
        (stored as UnsavedAnnotationSavesStorage | undefined)?.entries ?? []
      );
    },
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
    expect((await getStored()).map((entry) => entry.annotationId)).toEqual([
      "note-1",
    ]);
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
    expect((await getStored()).map((entry) => entry.annotationId)).toEqual([
      "note-2",
    ]);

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

describe("note backup ownership", () => {
  it("reports a failed initial backup read", async () => {
    const error = new Error("cannot read backups");
    const { globalLogic, capturedErrors } = await setupAnnotationSaveTest({
      beforeRead: () => {
        throw error;
      },
    });
    await expect(globalLogic.retryUnsavedAnnotationSaves()).rejects.toThrow(
      error.message,
    );
    expect(capturedErrors).toContainEqual(expect.objectContaining({ error }));
  });

  it("continues with the next note when a draft recheck fails", async () => {
    const error = new Error("cannot recheck draft");
    let reads = 0;
    const { globalLogic, capturedErrors, getStored } =
      await setupAnnotationSaveTest({
        stored: [
          buildStoredEntry("note-1", "First text"),
          buildStoredEntry("note-2", "Second text"),
        ],
        beforeRead: () => {
          if (++reads === 2) throw error;
        },
      });
    expect(await globalLogic.retryUnsavedAnnotationSaves()).toEqual({
      succeeded: ["note-2"],
      failed: ["note-1"],
    });
    expect(capturedErrors).toContainEqual(expect.objectContaining({ error }));
    expect((await getStored()).map((entry) => entry.annotationId)).toEqual([
      "note-1",
    ]);
    expect((await globalLogic.retryUnsavedAnnotationSaves()).succeeded).toEqual(
      ["note-1"],
    );
  });

  it("keeps both drafts when two different notes fail together", async () => {
    const { globalLogic, getStored } = await setupAnnotationSaveTest({
      save: async () => {
        throw new Error("Offline");
      },
    });

    await Promise.all([
      globalLogic.saveNoteToPage(buildNote("First text"), "page-1", "note-1"),
      globalLogic.saveNoteToPage(buildNote("Second text"), "page-1", "note-2"),
    ]);

    expect(
      (await getStored()).map((entry) => entry.annotationId).sort(),
    ).toEqual(["note-1", "note-2"]);
  });

  it("keeps a newer failed edit when an earlier retry succeeds", async () => {
    const retry = Promise.withResolvers<void>();
    const { globalLogic, getStored, saveRequests } =
      await setupAnnotationSaveTest({
        stored: [buildStoredEntry("note-1", "First text")],
        save: async (request) => {
          if (getNoteText(request) === "First text") return retry.promise;
          throw new Error("Offline");
        },
      });

    const pending = globalLogic.retryUnsavedAnnotationSaves();
    await vi.waitFor(() => expect(saveRequests).toHaveLength(1));
    const edit = globalLogic.saveNoteToPage(
      buildNote("Second text"),
      "page-1",
      "note-1",
      true,
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    retry.resolve();
    await Promise.all([pending, edit]);

    expect((await getStored()).map((entry) => entry.annotationId)).toEqual([
      "note-1",
    ]);
    expect(
      JSON.stringify((await getStored())[0]?.noteEntity.content),
    ).toContain("Second text");
  });

  it("does not retry a different account's draft", async () => {
    const draft = buildStoredEntry("note-1", "First text");
    draft.noteEntity.user_id = "user-2";
    const { globalLogic, saveRequests, getStored } =
      await setupAnnotationSaveTest({
        stored: [draft],
      });

    await globalLogic.retryUnsavedAnnotationSaves();

    expect(saveRequests).toEqual([]);
    expect(await getStored()).toEqual([draft]);
  });
});

it("does not mark a different account's note saved after a switch", async () => {
  const reply = Promise.withResolvers<void>();
  const { globalLogic, saveRequests } = await setupAnnotationSaveTest({
    save: () => reply.promise,
  });
  const saving = globalLogic.saveNoteToPage(
    buildNote("First text"),
    "page-1",
    "note-1",
  );
  await vi.waitFor(() => expect(saveRequests).toHaveLength(1));
  expect(saveRequests[0]).toMatchObject({ expectedUserId: "user-1" });
  globalLogic.acceptAuthenticatedUser(buildTestUser({ id: "user-2" }));
  const other = {
    ...buildAnnotationEntity("note-1", "Other"),
    user_id: "user-2",
    unsaved: true,
  };
  globalLogic.addContentEntitiesToCache([other]);
  reply.resolve();
  await saving;
  expect(globalLogic.state.contentEntities["note-1"]).toMatchObject({
    user_id: "user-2",
    unsaved: true,
  });
});

it("keeps the next edit optimistic while the older failure drains", async () => {
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const { globalLogic, saveRequests } = await setupAnnotationSaveTest({
    save: (request) =>
      getNoteText(request) === "First text" ? first.promise : second.promise,
  });
  const older = globalLogic.saveNoteToPage(
    buildNote("First text"),
    "page-1",
    "note-1",
  );
  await vi.waitFor(() => expect(saveRequests).toHaveLength(1));
  const newer = globalLogic.saveNoteToPage(
    buildNote("Second text"),
    "page-1",
    "note-1",
    true,
  );
  first.reject(new Error("offline"));
  await vi.waitFor(() => expect(saveRequests).toHaveLength(2));
  const cached = globalLogic.state.contentEntities["note-1"];
  expect(JSON.stringify(cached)).toContain("Second text");
  expect(cached).not.toHaveProperty("localSaveFailed");
  second.resolve();
  await Promise.all([older, newer]);
});

it("does not restore an old draft after a newer edit is saved", async () => {
  const read = Promise.withResolvers<void>();
  const holds = [read.promise];
  const { globalLogic } = await setupAnnotationSaveTest({
    stored: [buildStoredEntry("note-1", "First text")],
    holdRead: () => holds.shift(),
  });
  const restoring = globalLogic.loadUnsavedAnnotationSavesFromLocalStorage();
  await globalLogic.saveNoteToPage(
    buildNote("Second text"),
    "page-1",
    "note-1",
    true,
  );
  read.resolve();
  await restoring;
  const cached = globalLogic.state.contentEntities["note-1"];
  expect(cached).toMatchObject({ unsaved: false });
  expect(JSON.stringify(cached)).toContain("Second text");
});

it("keeps the error state when a step throws", async () => {
  // Stored data of an older version can miss the references.
  const broken = {
    ...buildStoredEntry("note-1", "First text"),
    unsavedReferences: null,
  } as never;
  const { globalLogic, errors, logger } = await setupAnnotationSaveTest({
    stored: [broken, buildStoredEntry("note-2", "Second text")],
  });
  await globalLogic.loadUnsavedAnnotationSavesFromLocalStorage();
  expect(logger.entries).toContainEqual(
    expect.objectContaining({
      message: "Failed to load unsaved annotation saves",
    }),
  );
  expect(await globalLogic.retryUnsavedAnnotationSaves()).toEqual({
    succeeded: ["note-2"],
    failed: ["note-1"],
  });

  const malformed = { type: "doc", content: [null] } as never;
  await expect(
    globalLogic.saveNoteToPage(malformed, "page-1", "note-3", false, {
      skipAutoSourceReference: true,
    }),
  ).rejects.toThrow();
  expect(errors).toEqual([
    expect.stringContaining("Error saving note to page: "),
  ]);
});

it("keeps the note as a draft when a step throws after the save was accepted", async () => {
  const { globalLogic, errors, getStored } = await setupAnnotationSaveTest({
    save: async () => ({ entities: [null] }),
  });
  globalLogic.addContentEntitiesToCache([
    { ...buildPageEntity("page-1"), unsaved: true } as never,
  ]);

  const saved = await globalLogic.saveNoteToPage(
    buildNote("First text"),
    "page-1",
    "note-1",
  );

  expect(saved).toBe("note-1");
  expect((await getStored()).map((entry) => entry.annotationId)).toEqual([
    "note-1",
  ]);
  expect(errors).toEqual([expect.stringContaining("We saved it to local")]);
  expect(globalLogic["hasInFlightSourceContentSave"]("page-1")).toBe(false);
});

it("continues with the next draft when a step throws after a retry", async () => {
  const { globalLogic } = await setupAnnotationSaveTest({
    save: async (request) => ({
      entities: request.annotationId === "note-1" ? [null] : [],
    }),
    stored: [
      buildStoredEntry("note-1", "First text"),
      buildStoredEntry("note-2", "Second text"),
    ],
  });
  expect(await globalLogic.retryUnsavedAnnotationSaves()).toEqual({
    succeeded: ["note-2"],
    failed: ["note-1"],
  });
});
