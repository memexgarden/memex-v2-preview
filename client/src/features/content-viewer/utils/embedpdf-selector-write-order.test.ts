// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { persistSelectedEmbedPdfAnnotationAppearance } from "./embedpdf-annotation-appearance-save";
import { deleteSelectorOfDeletedEmbedPdfAnnotation } from "./embedpdf-annotation-deletion";
import { saveEmbedPdfPaintedAnnotationSelector } from "./embedpdf-selector-save";
import {
  createReaderContext,
  createResolvedDocument,
  DOCUMENT_ID,
  highlightAnnotation,
  PDF_ID,
  SELECTOR_ID,
  textSelector,
} from "./test-fixtures/embedpdf-fakes";

const BLUE = "#A7E8FF";
const GREEN = "#A7FBB2";
const moved = () =>
  highlightAnnotation({
    segmentRects: [
      { origin: { x: 50, y: 60 }, size: { width: 100, height: 12 } },
    ],
  });

/** The app with a background module whose writes end when the test says so. */
function setup(contentEntities: ContentEntity[] = [textSelector()]) {
  const sent: Array<{
    kind: "update" | "delete" | "save";
    color?: unknown;
    selector?: unknown;
    finish(): void;
    fail(): void;
  }> = [];
  const hold = <T>(
    kind: "update" | "delete" | "save",
    result: T,
    selector?: unknown,
  ) =>
    new Promise<T>((resolve, reject) => {
      sent.push({
        kind,
        selector,
        color: (selector as { color?: unknown } | undefined)?.color,
        finish: () => resolve(result),
        fail: () => reject(new Error("offline")),
      });
    });
  const reader = createReaderContext({
    contentEntities,
    pageInteractions: {
      updateSelector: ({ selector }: { selector: unknown }) =>
        hold("update", undefined, selector),
      saveContentEntity: ({ data }: { data: ContentEntity }) =>
        hold("save", data, data),
      deleteSelector: () => hold("delete", undefined),
    },
  });
  // Each call has its own maps, as a viewer that was closed and opened again.
  const changeColor = (
    color: string,
    pendingSave?: Promise<ReturnType<typeof textSelector> | null>,
  ) =>
    persistSelectedEmbedPdfAnnotationAppearance({
      annotations: [highlightAnnotation()],
      documentId: DOCUMENT_ID,
      context: reader.context,
      nativeAnnotationSavePromisesRef: {
        current: new Map(
          pendingSave ? [[`${DOCUMENT_ID}:${SELECTOR_ID}`, pendingSave]] : [],
        ),
      },
      pendingAnnotationAppearancePatchesRef: { current: new Map() },
      patch: { color },
    }).then(
      () => "saved",
      () => "failed",
    );
  const saveAnnotation = (annotation = highlightAnnotation()) =>
    saveEmbedPdfPaintedAnnotationSelector({
      annotation,
      render: null,
      documentId: DOCUMENT_ID,
      context: reader.context,
      resolvedDocument: createResolvedDocument(),
    });
  const remove = () =>
    deleteSelectorOfDeletedEmbedPdfAnnotation({
      annotation: highlightAnnotation({
        custom: { memexSelectorId: SELECTOR_ID },
      }),
      context: reader.context,
      pendingEmbedPdfTextMarkupRecolorsRef: { current: new Map() },
      pendingEmbedPdfSelectorDeletesRef: { current: new Set() },
    });
  const color = () =>
    (reader.state.contentEntities[SELECTOR_ID] as { color?: number })?.color;
  const signInOtherAccount = () => {
    reader.state.user = { id: "55555555-5555-4555-8555-555555555555" };
    reader.state.contentEntities = {};
    reader.state.referencesByContentEntityId = {};
  };
  const sends = (count: number) =>
    vi.waitFor(() => expect(sent).toHaveLength(count));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    ...reader,
    sent,
    sends,
    settle,
    changeColor,
    saveAnnotation,
    remove,
    color,
    signInOtherAccount,
  };
}

it("sends two colors of one highlight in the order of the clicks", async () => {
  const app = setup();
  const blue = app.changeColor(BLUE);
  const green = app.changeColor(GREEN);
  await app.settle();
  expect(app.color()).toBe(2);
  expect(app.sent.map((write) => write.color)).toEqual([3]);
  app.sent[0]!.finish();
  await app.sends(2);
  expect(app.sent[1]!.color).toBe(2);
  app.sent[1]!.finish();
  expect(await Promise.all([blue, green])).toEqual(["saved", "saved"]);
  expect(app.color()).toBe(2);
});

it("shows the stored color again when both color changes fail", async () => {
  const app = setup();
  const blue = app.changeColor(BLUE);
  const green = app.changeColor(GREEN);
  await app.sends(1);
  app.sent[0]!.fail();
  await app.sends(2);
  expect(app.color()).toBe(2);
  app.sent[1]!.fail();
  expect(await Promise.all([blue, green])).toEqual(["failed", "failed"]);
  expect(app.color()).toBe(1);
});

it("keeps a color that was chosen while the moved highlight was saved, and the new place", async () => {
  const app = setup();
  const move = app.saveAnnotation(moved());
  await app.sends(1);
  const green = app.changeColor(GREEN);
  app.sent[0]!.finish();
  await move;
  expect(app.color()).toBe(2);
  await app.sends(2);
  const place = (selector: unknown) =>
    (selector as ReturnType<typeof textSelector>).position?.selectors;
  expect(app.sent[1]!.color).toBe(2);
  expect(place(app.sent[1]!.selector)).toEqual(place(app.sent[0]!.selector));
  app.sent[1]!.finish();
  expect(await green).toBe("saved");
  expect(app.state.contentEntities[SELECTOR_ID]).toEqual(app.sent[1]!.selector);
});

it("stores a color that was chosen while the new highlight was saved", async () => {
  const app = setup([]);
  const create = app.saveAnnotation();
  await app.sends(1);
  const green = app.changeColor(GREEN, create as never);
  app.sent[0]!.finish();
  await app.sends(2);
  expect(app.sent[1]).toMatchObject({ kind: "update", color: 2 });
  app.sent[1]!.finish();
  expect(await green).toBe("saved");
  expect(app.color()).toBe(2);
});

it("does not show a highlight again that was deleted during its save", async () => {
  const app = setup();
  const move = app.saveAnnotation(moved());
  await app.sends(1);
  app.remove();
  app.sent[0]!.finish();
  await move;
  await app.sends(2);
  expect(app.sent[1]!.kind).toBe("delete");
  app.sent[1]!.finish();
  await app.settle();
  expect(app.state.contentEntities).toEqual({});
  expect(app.state.referencesByContentEntityId).toEqual({});
});

it("does not put a highlight into the account that signed in during its save or delete", async () => {
  const saving = setup([]);
  const create = saving.saveAnnotation();
  await saving.sends(1);
  saving.signInOtherAccount();
  saving.sent[0]!.finish();
  expect(await create).toBeNull();
  expect(saving.state.contentEntities).toEqual({});
  expect(saving.state.referencesByContentEntityId).toEqual({});

  const deleting = setup();
  deleting.state.referencesByContentEntityId = {
    [PDF_ID]: { contentEntityIds: [{ id: SELECTOR_ID }], tagIds: [] },
  };
  deleting.remove();
  await deleting.sends(1);
  deleting.signInOtherAccount();
  deleting.sent[0]!.fail();
  await vi.waitFor(() => expect(deleting.capturedErrors).toHaveLength(1));
  expect(deleting.state.contentEntities).toEqual({});
  expect(deleting.state.referencesByContentEntityId).toEqual({});
});

it("saves a new highlight when the user loads during the save", async () => {
  const app = setup([]);
  const { user } = app.state;
  Object.assign(app.state, { user: null });
  const create = app.saveAnnotation();
  await app.sends(1);
  Object.assign(app.state, { user });
  app.sent[0]!.finish();
  expect(await create).toMatchObject({ id: SELECTOR_ID });
  expect(app.color()).toBe(1);
});

it("does not send a waiting color to the account that signed in", async () => {
  const app = setup();
  const blue = app.changeColor(BLUE);
  const green = app.changeColor(GREEN);
  await app.sends(1);
  app.signInOtherAccount();
  app.sent[0]!.finish();
  expect(await Promise.all([blue, green])).toEqual(["saved", "failed"]);
  expect(app.sent).toHaveLength(1);
  expect(app.state.contentEntities).toEqual({});
});
