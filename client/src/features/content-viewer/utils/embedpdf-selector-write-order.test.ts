import { expect, it, onTestFinished, vi } from "vitest";
import type { TextSelectorEntity } from "@app/common/features/page-interactions/types";
import { PdfDocumentRendererLogic } from "../ui/pdf-document-renderer-logic";
import { persistSelectedEmbedPdfAnnotationAppearance } from "./embedpdf-annotation-appearance-save";
import {
  createResolvedDocument,
  DOCUMENT_ID,
  highlightAnnotation,
  textSelector,
} from "./test-fixtures/embedpdf-fakes";
import {
  BLUE,
  COLOR_IDS,
  GREEN,
  place,
  setupHighlightWrites,
} from "./test-fixtures/highlight-write-app";

it("stores two colors of one highlight in the order of the clicks", async () => {
  const app = await setupHighlightWrites();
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
  const app = await setupHighlightWrites();
  await app.removeFromLibrary();

  const blue = app.changeColor(BLUE);
  const green = app.changeColor(GREEN);

  expect(await Promise.all([blue, green])).toEqual(["failed", "failed"]);
  expect(app.shown()?.color).toBe(COLOR_IDS.stored);
}, 30_000);

it("keeps a color that was chosen while the moved highlight was saved, and the new place", async () => {
  const app = await setupHighlightWrites();
  expect(await app.changeColor(BLUE)).toBe("saved");
  const held = app.holdNext("user_content_entities");
  const move = app.saveAnnotation(app.moved());
  await held.reached;
  expect(await app.storedColor()).toBe(COLOR_IDS.blue);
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
  const app = await setupHighlightWrites({ isNew: true });
  const create = app.saveAnnotation();
  const green = app.changeColor(GREEN, create);
  await app.finishSave();

  expect(await green).toBe("saved");
  expect(await app.storedColor()).toBe(COLOR_IDS.green);
  expect(app.shown()?.color).toBe(COLOR_IDS.green);
}, 30_000);

it("does not put a new highlight into the account that signed in during its save", async () => {
  const app = await setupHighlightWrites({ isNew: true });
  const create = app.saveAnnotation().then(
    () => "saved",
    (error: Error) => error.message,
  );
  await app.saves.next();
  await app.signInOtherAccount();

  await app.finishSave();

  expect(await create).toBe(
    "Your account changed. Check which account is signed in, then try again.",
  );
  expect(app.shown()).toBeUndefined();
  expect(app.isReferenced()).toBe(false);
}, 30_000);

it.each(["color", "style", "move"])(
  "sends no %s that waits behind a failed color",
  async (kind) => {
    const app = await setupHighlightWrites();
    const held = app.holdColor();
    const blue = app.changeColor(BLUE);
    await held.reached;
    const next =
      kind === "color"
        ? app.changeColor(GREEN)
        : kind === "style"
          ? app.changeAppearance({ textMarkupStyle: "underline" })
          : app.saveAnnotation(app.moved()).catch(() => "failed");
    // The next change reads the background, so give it time to wait in line.
    await new Promise((resolve) => setTimeout(resolve, 300));
    const sent = app.paths.length;

    held.fail(new Error("offline"));

    expect(await Promise.all([blue, next])).toEqual(["failed", "failed"]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(app.paths.slice(sent)).toEqual([]);
    expect(app.saves.requests).toEqual([]);
    expect(app.shown()).toEqual(textSelector({ id: app.id }));
  },
  30_000,
);

it("keeps the order of two colors when the viewer closes and opens between them", async () => {
  const app = await setupHighlightWrites();
  const resolvedDocument = createResolvedDocument();
  const openViewer = async () => {
    const viewer = new PdfDocumentRendererLogic({
      viewerActions: {
        handleReady: () => undefined,
        handleKeyDown: () => undefined,
        handleViewerEvent: () => undefined,
      },
      initialInputs: {
        context: app.context,
        resolvedDocument,
        document: resolvedDocument.document,
        browserFile: {
          createObjectUrl: () => "blob:paper",
          revokeObjectUrl: () => undefined,
        },
      } as unknown as ConstructorParameters<
        typeof PdfDocumentRendererLogic
      >[0]["initialInputs"],
    });
    await viewer.initialize();
    onTestFinished(() => viewer.cleanup());
    return {
      close: () => viewer.cleanup(),
      changeColor: (color: string) =>
        persistSelectedEmbedPdfAnnotationAppearance({
          annotations: [highlightAnnotation({ id: app.id })],
          documentId: DOCUMENT_ID,
          context: viewer.inputs.context,
          nativeAnnotationSavePromisesRef:
            viewer.nativeAnnotationSavePromisesRef,
          pendingAnnotationAppearancePatchesRef:
            viewer.pendingAnnotationAppearancePatchesRef,
          patch: { color },
        }),
    };
  };
  const writes = () =>
    app.paths.filter((path) => path === "user_content_entities");
  const held = app.holdColor();
  const closed = await openViewer();
  const blue = closed.changeColor(BLUE);
  await held.reached;
  await closed.close();
  const opened = await openViewer();
  const green = opened.changeColor(GREEN);
  await vi.waitFor(() => expect(app.shown()?.color).toBe(COLOR_IDS.green));
  // The second color must wait, so give it time to be sent too early.
  await expect(
    vi.waitFor(() => expect(writes()).toHaveLength(2), { timeout: 500 }),
  ).rejects.toThrow();

  held.release();
  await Promise.all([blue, green]);

  expect(await app.storedColor()).toBe(COLOR_IDS.green);
  expect(app.shown()?.color).toBe(COLOR_IDS.green);
}, 30_000);

it("saves a new highlight when the user loads during the save", async () => {
  const app = await setupHighlightWrites({ isNew: true, signedOut: true });
  const create = app.saveAnnotation();
  await app.saves.next();
  app.globalLogic.acceptAuthenticatedUser(app.firstUser);

  await app.finishSave();

  expect(await create).toMatchObject({ id: app.id });
  expect(await app.storedColor()).toBe(COLOR_IDS.stored);
  expect(app.shown()?.color).toBe(COLOR_IDS.stored);
}, 30_000);

it("does not send a waiting color to the account that signed in", async () => {
  const app = await setupHighlightWrites();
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

it("does not color a new highlight after its save failed", async () => {
  const app = await setupHighlightWrites({ isNew: true, isRectangle: true });
  const create = app.saveAnnotation().catch(() => "failed");
  const { fail } = await app.saves.next();
  const green = app.changeColor(GREEN);
  await vi.waitFor(() => expect(app.shown()?.color).toBe(COLOR_IDS.green));

  fail(new Error("offline"));

  expect(await Promise.all([create, green])).toEqual(["failed", "failed"]);
  expect(app.paths).not.toContain("content_entities_relationships");
  expect(app.shown()).toBeUndefined();
}, 30_000);

it("does not save a moved highlight after its first save failed, but the next move", async () => {
  const app = await setupHighlightWrites({ isNew: true, isRectangle: true });
  const create = app.saveAnnotation().catch(() => "failed");
  const { fail } = await app.saves.next();
  const move = app.saveAnnotation(app.moved()).catch(() => "failed");

  fail(new Error("offline"));

  expect(await Promise.all([create, move])).toEqual(["failed", "failed"]);
  expect(app.saves.requests).toHaveLength(1);
  expect(app.shown()).toBeUndefined();

  const nextMove = app.saveAnnotation(app.moved());
  await app.finishSave(1);
  expect(place(app.shown())).toEqual(
    place((await nextMove) as unknown as TextSelectorEntity),
  );
}, 30_000);

it("does not color a rectangle in the place of a move that failed", async () => {
  const app = await setupHighlightWrites({ isNew: true, isRectangle: true });
  const create = app.saveAnnotation();
  await app.finishSave();
  const storedPlace = place((await create) as unknown as TextSelectorEntity);
  const held = app.holdNext("update_owned_selector");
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
  const app = await setupHighlightWrites();
  await app.removeFromLibrary();
  const held = app.holdNext("user_content_entities");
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
  const app = await setupHighlightWrites();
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
