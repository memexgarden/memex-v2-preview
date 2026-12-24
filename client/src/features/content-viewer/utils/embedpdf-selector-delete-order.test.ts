import { expect, it, onTestFinished, vi } from "vitest";
import { textSelector } from "./test-fixtures/embedpdf-fakes";
import {
  BLUE,
  COLOR_IDS,
  setupHighlightWrites,
} from "./test-fixtures/highlight-write-app";

it("does not show a highlight again that was deleted during its save", async () => {
  const app = await setupHighlightWrites();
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

it("does not put a highlight back into the account that signed in during its delete", async () => {
  const app = await setupHighlightWrites();
  app.remove();
  const { reply } = await app.deletes.next();
  await app.signInOtherAccount();

  reply.reject(new Error("offline"));

  await vi.waitFor(() => expect(app.capturedErrors).not.toHaveLength(0));
  expect(app.shown()).toBeUndefined();
  expect(app.isReferenced()).toBe(false);
}, 30_000);

it("shows a highlight again when its delete fails, and reports the failure one time", async () => {
  const app = await setupHighlightWrites();
  const pendingDeletes = new Set<string>();
  app.remove(pendingDeletes);
  expect(app.shown()).toBeUndefined();
  const { reply } = await app.deletes.next();

  const failure = new Error("offline");
  reply.reject(failure);

  await vi.waitFor(() => expect(app.messages).not.toHaveLength(0));
  expect(app.shown()?.color).toBe(COLOR_IDS.stored);
  expect(app.isReferenced()).toBe(true);
  expect(await app.storedIds()).toEqual([app.id]);
  expect(app.countReports(failure)).toEqual({ logged: 1, captured: 1 });
  expect(app.messages).toEqual(["Failed to delete PDF highlight"]);
  expect(pendingDeletes.size).toBe(0);
}, 30_000);

it("deletes a highlight after a color change that failed, and no other highlight", async () => {
  const app = await setupHighlightWrites();
  const other = textSelector({ id: crypto.randomUUID() });
  await app.storeSelector(other);
  const held = app.holdColor();
  const blue = app.changeColor(BLUE);
  await held.reached;
  app.remove();
  held.fail(new Error("offline"));

  const request = await app.finishDelete();

  expect(await blue).toBe("failed");
  expect(request).toEqual({ kind: "selector", selectorId: app.id });
  expect(await app.storedIds()).toEqual([other.id]);
  expect(app.shown()).toBeUndefined();
}, 30_000);

it("reports a defect in a delete one time and shows the highlight again", async () => {
  const app = await setupHighlightWrites();
  const { events } = app.globalLogic;
  const unhandled: unknown[] = [];
  const onUnhandled = (error: unknown) => unhandled.push(error);
  process.on("unhandledRejection", onUnhandled);
  onTestFinished(() => {
    process.off("unhandledRejection", onUnhandled);
  });
  const pendingDeletes = new Set<string>();
  app.remove(pendingDeletes);
  const { reply } = await app.deletes.next();
  // The undo draws the highlights again as its last step.
  const defect = new Error("Internal detail");
  const draw = vi.spyOn(events, "emitDetached");
  draw.mockImplementationOnce(() => {
    throw defect;
  });

  reply.reject(new Error("offline"));
  await vi.waitFor(() => expect(pendingDeletes.size).toBe(0));
  // A rejection that nobody handles is reported after the current turn.
  await new Promise((resolve) => setTimeout(resolve, 50));

  expect({ unhandled, messages: app.messages }).toEqual({
    unhandled: [],
    messages: ["Failed to delete PDF highlight"],
  });
  expect(app.countReports(defect)).toEqual({ logged: 1, captured: 0 });
  expect(app.shown()?.color).toBe(COLOR_IDS.stored);
  expect(app.isReferenced()).toBe(true);
  expect(await app.storedIds()).toEqual([app.id]);
}, 30_000);

it("deletes a highlight after a failed color, also when a move waits behind the delete", async () => {
  const app = await setupHighlightWrites();
  const held = app.holdColor();
  const blue = app.changeColor(BLUE);
  await held.reached;
  app.remove();
  const move = app.saveAnnotation(app.moved()).catch(() => "failed");
  // The delete is skipped with the move. The highlight must not show between.
  let timesShown = 0;
  app.globalLogic.subscribe(() => {
    if (app.shown()) timesShown += 1;
  });

  held.fail(new Error("offline"));
  const request = await app.finishDelete();

  expect(await Promise.all([blue, move])).toEqual(["failed", "failed"]);
  expect(request.selectorId).toBe(app.id);
  expect(app.deletes.calls).toHaveLength(1);
  expect(await app.storedIds()).toEqual([]);
  expect(timesShown).toBe(0);
  expect(app.messages).toEqual([]);
}, 30_000);

it("does not send a skipped delete to the account that signed in", async () => {
  const app = await setupHighlightWrites();
  const held = app.holdColor();
  const blue = app.changeColor(BLUE);
  await held.reached;
  const pendingDeletes = new Set<string>();
  app.remove(pendingDeletes);
  await app.signInOtherAccount();

  held.fail(new Error("offline"));

  expect(await blue).toBe("failed");
  await vi.waitFor(() => expect(pendingDeletes.size).toBe(0));
  expect(app.deletes.calls).toEqual([]);
  expect(await app.storedIds()).toEqual([app.id]);
  expect(app.shown()).toBeUndefined();
  expect(app.messages).toEqual([]);
}, 30_000);

it("keeps a new highlight away that was deleted after the user loaded during its save", async () => {
  const app = await setupHighlightWrites({
    isNew: true,
    isRectangle: true,
    signedOut: true,
  });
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

it("deletes a new highlight after its save failed, and keeps it away when the delete fails", async () => {
  const app = await setupHighlightWrites({ isNew: true, isRectangle: true });
  const create = app.saveAnnotation().catch(() => "failed");
  const { reply } = await app.saves.next();
  expect(app.shown()).toBeDefined();
  const pendingDeletes = new Set<string>();
  app.remove(pendingDeletes);
  reply.reject(new Error("offline"));
  expect(await create).toBe("failed");

  const deletion = await app.deletes.next();
  deletion.reply.reject(new Error("offline"));

  await vi.waitFor(() => expect(app.capturedErrors).not.toHaveLength(0));
  expect(app.shown()).toBeUndefined();
  expect(app.isReferenced()).toBe(false);
  expect(pendingDeletes.size).toBe(0);
}, 30_000);
