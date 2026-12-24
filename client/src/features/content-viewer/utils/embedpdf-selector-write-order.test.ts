import { expect, it, vi } from "vitest";
import type { RenderCapability } from "@embedpdf/react-pdf-viewer";
import type { TextSelectorEntity } from "@app/common/features/page-interactions/types";
import type { PdfRendererContext } from "./pdf-renderer-types";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { persistSelectedEmbedPdfAnnotationAppearance } from "./embedpdf-annotation-appearance-save";
import { deleteSelectorOfDeletedEmbedPdfAnnotation } from "./embedpdf-annotation-deletion";
import { saveEmbedPdfPaintedAnnotationSelector } from "./embedpdf-selector-save";
import {
  createResolvedDocument,
  DOCUMENT_ID,
  highlightAnnotation,
  PDF_ID,
  rectangleAnnotation,
  textSelector,
} from "./test-fixtures/embedpdf-fakes";

const BLUE = "#A7E8FF";
const GREEN = "#A7FBB2";
const COLOR_IDS = { stored: 1, green: 2, blue: 3 };

const place = (selector: TextSelectorEntity | undefined) =>
  selector?.position?.selectors;

const render = {
  forDocument: () => ({
    renderPageRect: () => ({
      wait: (resolve: (blob: Blob) => void) =>
        resolve(
          new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
        ),
    }),
  }),
} as unknown as RenderCapability;

/** Node decodes no image, so the app sends the image without compression. */
function stubFailedImageDecode(): void {
  vi.stubGlobal(
    "Image",
    class {
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onerror?.());
      }
    },
  );
}

/**
 * The real app with its background and database. Only cloud functions are
 * doubles. Each save and delete of an item waits for the test, and then
 * changes the database as the server does. The upload of an image succeeds at
 * once.
 */
async function setup(options?: {
  isNew?: boolean;
  isRectangle?: boolean;
  signedOut?: boolean;
}) {
  const app = await setupSharedReadApp({ signedOut: options?.signedOut });
  const { globalLogic, sql, firstUser } = app;
  const id = crypto.randomUUID();
  if (options?.isRectangle) stubFailedImageDecode();
  app.cloud.setMockResponse("upload-image", async () => ({ success: true }));
  const highlight = (overrides?: Parameters<typeof highlightAnnotation>[0]) =>
    options?.isRectangle
      ? rectangleAnnotation({ id, ...overrides })
      : highlightAnnotation({ id, ...overrides });
  const moved = () =>
    highlight({
      rect: { origin: { x: 50, y: 60 }, size: { width: 100, height: 12 } },
      segmentRects: [
        { origin: { x: 50, y: 60 }, size: { width: 100, height: 12 } },
      ],
    });

  const storeSelector = async (
    selector: TextSelectorEntity,
    userId = firstUser.id,
  ) => {
    const { id: _id, type: _type, color, ...metadata } = selector;
    await sql.query(
      "insert into public.content_entities (id, type, metadata, user_id) values ($1, 'selector', $2, $3) on conflict (id) do update set metadata = excluded.metadata",
      // The server keeps the owner only for a selector that nobody else has.
      [
        id,
        JSON.stringify(metadata),
        selector.selector_type === "text_selector" ? null : userId,
      ],
    );
    await sql.query(
      "insert into public.user_content_entities (user_id, content_id, content_type, highlight_color) values ($1, $2, 'selector', $3)",
      [userId, id, color],
    );
  };
  const removeFromLibrary = () =>
    sql.query(
      "delete from public.user_content_entities where content_id = $1",
      [id],
    );
  const storedColor = async () => {
    const { rows } = await sql.query<{ highlight_color: number }>(
      "select highlight_color from public.user_content_entities where content_id = $1",
      [id],
    );
    return rows[0]?.highlight_color;
  };
  const saves = holdCloudCalls<{ data: TextSelectorEntity }>(
    app.cloud,
    "save-content-entity",
  );
  const finishSave = async (index = 0) => {
    const { input, reply } = await saves.next(index);
    await storeSelector(input.data);
    reply.resolve({ entity: input.data, entities: [input.data], isNew: true });
  };
  const deletes = holdCloudCalls(app.cloud, "delete-content-entity");
  const finishDelete = async () => {
    const { reply } = await deletes.next();
    await removeFromLibrary();
    reply.resolve({});
  };

  if (!options?.isNew) {
    const selector = textSelector({ id });
    await storeSelector(selector);
    globalLogic.addContentEntitiesToCache([selector]);
    globalLogic.mergeReferencesByContentEntityId({
      [PDF_ID]: { contentEntityIds: [{ id }], tagIds: [] },
    });
  }
  const context = {
    globalLogic,
    events: globalLogic.events,
    bgModules: app.bgModules,
    services: app.uiServices,
  } as unknown as PdfRendererContext;

  // Each call has its own maps, as a viewer that was closed and opened again.
  const changeColor = (
    color: string,
    pendingSave?: ReturnType<typeof saveEmbedPdfPaintedAnnotationSelector>,
  ) =>
    persistSelectedEmbedPdfAnnotationAppearance({
      annotations: [highlight()],
      documentId: DOCUMENT_ID,
      context,
      nativeAnnotationSavePromisesRef: {
        current: new Map(
          pendingSave ? [[`${DOCUMENT_ID}:${id}`, pendingSave]] : [],
        ),
      },
      pendingAnnotationAppearancePatchesRef: { current: new Map() },
      patch: { color },
    }).then(
      () => "saved",
      () => "failed",
    );
  const saveAnnotation = (annotation = highlight()) =>
    saveEmbedPdfPaintedAnnotationSelector({
      annotation,
      render,
      documentId: DOCUMENT_ID,
      context,
      resolvedDocument: createResolvedDocument(),
    });
  const remove = () =>
    deleteSelectorOfDeletedEmbedPdfAnnotation({
      annotation: highlight({ custom: { memexSelectorId: id } }),
      context,
      pendingEmbedPdfTextMarkupRecolorsRef: { current: new Map() },
      pendingEmbedPdfSelectorDeletesRef: { current: new Set() },
    });
  const shown = () =>
    globalLogic.state.contentEntities[id] as TextSelectorEntity | undefined;
  return {
    ...app,
    id,
    moved,
    storeSelector,
    saves,
    deletes,
    finishSave,
    finishDelete,
    removeFromLibrary,
    storedColor,
    changeColor,
    saveAnnotation,
    remove,
    shown,
    isReferenced: () =>
      globalLogic.state.referencesByContentEntityId[
        PDF_ID
      ]?.contentEntityIds.some((reference) => reference.id === id) ?? false,
    /** Holds the answer of the next color change. The database has it then. */
    holdColor: () => app.holdNext("user_content_entities"),
    signInOtherAccount: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
      globalLogic.removeViewerSelectorFromCache(id);
    },
  };
}

it("stores two colors of one highlight in the order of the clicks", async () => {
  const app = await setup();
  const held = app.holdColor();
  const blue = app.changeColor(BLUE);
  await held.reached;
  const green = app.changeColor(GREEN);
  await vi.waitFor(() => expect(app.shown()?.color).toBe(COLOR_IDS.green));
  const writes = () =>
    app.paths.filter((path) => path === "user_content_entities");
  // The second color must wait, so give it time to be sent too early.
  await expect(
    vi.waitFor(() => expect(writes()).toHaveLength(2), { timeout: 500 }),
  ).rejects.toThrow();
  expect(await app.storedColor()).toBe(COLOR_IDS.blue);

  held.release();

  expect(await Promise.all([blue, green])).toEqual(["saved", "saved"]);
  expect(await app.storedColor()).toBe(COLOR_IDS.green);
  expect(app.shown()?.color).toBe(COLOR_IDS.green);
}, 30_000);

it("shows the stored color again when both color changes fail", async () => {
  const app = await setup();
  await app.removeFromLibrary();

  const blue = app.changeColor(BLUE);
  const green = app.changeColor(GREEN);

  expect(await Promise.all([blue, green])).toEqual(["failed", "failed"]);
  expect(app.shown()?.color).toBe(COLOR_IDS.stored);
}, 30_000);

it("keeps a color that was chosen while the moved highlight was saved, and the new place", async () => {
  const app = await setup();
  const held = app.holdColor();
  const move = app.saveAnnotation(app.moved());
  await held.reached;
  const green = app.changeColor(GREEN);
  await vi.waitFor(() => expect(app.shown()?.color).toBe(COLOR_IDS.green));

  held.release();
  const movedPlace = place((await move) as TextSelectorEntity);

  expect(await green).toBe("saved");
  expect(await app.storedColor()).toBe(COLOR_IDS.green);
  expect(app.shown()?.color).toBe(COLOR_IDS.green);
  expect(movedPlace).toBeDefined();
  expect(movedPlace).not.toEqual(place(textSelector()));
  expect(place(app.shown())).toEqual(movedPlace);
}, 30_000);

it("stores a color that was chosen while the new highlight was saved", async () => {
  const app = await setup({ isNew: true });
  const create = app.saveAnnotation();
  const green = app.changeColor(GREEN, create);
  await app.finishSave();

  expect(await green).toBe("saved");
  expect(await app.storedColor()).toBe(COLOR_IDS.green);
  expect(app.shown()?.color).toBe(COLOR_IDS.green);
}, 30_000);

it("does not show a highlight again that was deleted during its save", async () => {
  const app = await setup();
  const held = app.holdColor();
  const move = app.saveAnnotation(app.moved());
  await held.reached;
  app.remove();
  held.release();
  await move;
  expect(app.shown()).toBeUndefined();

  await app.finishDelete();

  await vi.waitFor(async () => expect(await app.storedColor()).toBeUndefined());
  expect(app.shown()).toBeUndefined();
  expect(app.isReferenced()).toBe(false);
}, 30_000);

it("does not put a new highlight into the account that signed in during its save", async () => {
  const app = await setup({ isNew: true });
  const create = app.saveAnnotation().then(
    () => "saved",
    (error: Error) => error.message,
  );
  await app.saves.next();
  await app.signInOtherAccount();

  await app.finishSave();

  expect(await create).toBe("Your account changed.");
  expect(app.shown()).toBeUndefined();
  expect(app.isReferenced()).toBe(false);
}, 30_000);

it("does not put a highlight back into the account that signed in during its delete", async () => {
  const app = await setup();
  app.remove();
  const { reply } = await app.deletes.next();
  await app.signInOtherAccount();

  reply.reject(new Error("offline"));

  await vi.waitFor(() => expect(app.capturedErrors).not.toHaveLength(0));
  expect(app.shown()).toBeUndefined();
  expect(app.isReferenced()).toBe(false);
}, 30_000);

it("shows a highlight again when its delete fails", async () => {
  const app = await setup();
  app.remove();
  expect(app.shown()).toBeUndefined();
  const { reply } = await app.deletes.next();

  reply.reject(new Error("offline"));

  await vi.waitFor(() => expect(app.shown()?.color).toBe(COLOR_IDS.stored));
  expect(app.isReferenced()).toBe(true);
  expect(await app.storedColor()).toBe(COLOR_IDS.stored);
}, 30_000);

it("deletes a highlight after a color change that failed", async () => {
  const app = await setup();
  await app.removeFromLibrary();
  const blue = app.changeColor(BLUE);
  app.remove();

  await app.finishDelete();

  expect(await blue).toBe("failed");
  expect(app.shown()).toBeUndefined();
}, 30_000);

it("saves a new highlight when the user loads during the save", async () => {
  const app = await setup({ isNew: true, signedOut: true });
  const create = app.saveAnnotation();
  await app.saves.next();
  app.globalLogic.acceptAuthenticatedUser(app.firstUser);

  await app.finishSave();

  expect(await create).toMatchObject({ id: app.id });
  expect(await app.storedColor()).toBe(COLOR_IDS.stored);
  expect(app.shown()?.color).toBe(COLOR_IDS.stored);
}, 30_000);

it("keeps a new highlight away that was deleted after the user loaded during its save", async () => {
  const app = await setup({ isNew: true, isRectangle: true, signedOut: true });
  const create = app.saveAnnotation();
  await app.saves.next();
  expect(app.shown()).toBeDefined();
  app.globalLogic.acceptAuthenticatedUser(app.firstUser);
  app.remove();
  // The delete must wait, so give it time to be sent too early.
  await expect(
    vi.waitFor(() => expect(app.deletes.calls).toHaveLength(1), {
      timeout: 500,
    }),
  ).rejects.toThrow();

  await app.finishSave();
  await create;
  await app.finishDelete();

  await vi.waitFor(async () => expect(await app.storedColor()).toBeUndefined());
  expect(app.shown()).toBeUndefined();
  expect(app.isReferenced()).toBe(false);
}, 30_000);

it("does not send a waiting color to the account that signed in", async () => {
  const app = await setup();
  const held = app.holdColor();
  const blue = app.changeColor(BLUE);
  await held.reached;
  const green = app.changeColor(GREEN);
  await vi.waitFor(() => expect(app.shown()?.color).toBe(COLOR_IDS.green));
  await app.signInOtherAccount();

  held.release();

  expect(await Promise.all([blue, green])).toEqual(["saved", "failed"]);
  expect(await app.storedColor()).toBe(COLOR_IDS.blue);
  expect(app.shown()).toBeUndefined();
}, 30_000);

it("deletes a new highlight after its save failed, and keeps it away when the delete fails", async () => {
  const app = await setup({ isNew: true, isRectangle: true });
  const create = app.saveAnnotation().catch(() => "failed");
  const { reply } = await app.saves.next();
  expect(app.shown()).toBeDefined();
  app.remove();
  reply.reject(new Error("offline"));
  expect(await create).toBe("failed");

  const deletion = await app.deletes.next();
  deletion.reply.reject(new Error("offline"));

  await vi.waitFor(() => expect(app.capturedErrors).not.toHaveLength(0));
  expect(app.shown()).toBeUndefined();
  expect(app.isReferenced()).toBe(false);
}, 30_000);

it("does not color a new highlight after its save failed", async () => {
  const app = await setup({ isNew: true, isRectangle: true });
  const create = app.saveAnnotation().catch(() => "failed");
  const { reply } = await app.saves.next();
  const green = app.changeColor(GREEN);
  await vi.waitFor(() => expect(app.shown()?.color).toBe(COLOR_IDS.green));

  reply.reject(new Error("offline"));

  expect(await Promise.all([create, green])).toEqual(["failed", "failed"]);
  expect(app.paths).not.toContain("content_entities_relationships");
  expect(app.shown()).toBeUndefined();
}, 30_000);

it("does not save a moved highlight after its first save failed, but the next move", async () => {
  const app = await setup({ isNew: true, isRectangle: true });
  const create = app.saveAnnotation().catch(() => "failed");
  const { reply } = await app.saves.next();
  const move = app.saveAnnotation(app.moved()).catch(() => "failed");

  reply.reject(new Error("offline"));

  expect(await Promise.all([create, move])).toEqual(["failed", "failed"]);
  expect(app.saves.calls).toHaveLength(1);
  expect(app.shown()).toBeUndefined();

  const nextMove = app.saveAnnotation(app.moved());
  await app.finishSave(1);
  expect(place(app.shown())).toEqual(
    place((await nextMove) as unknown as TextSelectorEntity),
  );
}, 30_000);

it("does not color a rectangle in the place of a move that failed", async () => {
  const app = await setup({ isNew: true, isRectangle: true });
  const create = app.saveAnnotation();
  await app.finishSave();
  const storedPlace = place((await create) as unknown as TextSelectorEntity);
  const held = app.holdNext("content_entities");
  const move = app.saveAnnotation(app.moved()).catch(() => "failed");
  await held.reached;
  expect(place(app.shown())).not.toEqual(storedPlace);
  const green = app.changeColor(GREEN);
  await vi.waitFor(() => expect(app.shown()?.color).toBe(COLOR_IDS.green));

  held.fail(new Error("offline"));

  expect(await Promise.all([move, green])).toEqual(["failed", "failed"]);
  expect(app.paths).not.toContain("content_entities_relationships");
  expect(place(app.shown())).toEqual(storedPlace);
  expect(app.shown()?.color).toBe(COLOR_IDS.stored);
}, 30_000);

it("skips a color after a failed move, and saves the next color", async () => {
  const app = await setup();
  await app.removeFromLibrary();
  const held = app.holdColor();
  const move = app.saveAnnotation(app.moved()).catch(() => "failed");
  await held.reached;
  const green = app.changeColor(GREEN);
  await vi.waitFor(() => expect(app.shown()?.color).toBe(COLOR_IDS.green));
  await app.storeSelector(textSelector({ id: app.id }));

  held.release();

  expect(await Promise.all([move, green])).toEqual(["failed", "failed"]);
  expect(await app.storedColor()).toBe(COLOR_IDS.stored);
  expect(app.shown()).toEqual(textSelector({ id: app.id }));

  expect(await app.changeColor(BLUE)).toBe("saved");
  expect(await app.storedColor()).toBe(COLOR_IDS.blue);
  expect(app.shown()?.color).toBe(COLOR_IDS.blue);
}, 30_000);

it("saves a color of the next account after a color of the previous account failed", async () => {
  const app = await setup();
  await app.removeFromLibrary();
  const held = app.holdColor();
  const blue = app.changeColor(BLUE);
  await held.reached;
  await app.signInOtherAccount();
  await app.storeSelector(textSelector({ id: app.id }), app.secondUser.id);
  app.globalLogic.addContentEntitiesToCache([textSelector({ id: app.id })]);
  const green = app.changeColor(GREEN);

  held.release();

  expect(await Promise.all([blue, green])).toEqual(["failed", "saved"]);
  expect(await app.storedColor()).toBe(COLOR_IDS.green);
}, 30_000);
