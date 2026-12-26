import { expect, it, onTestFinished, vi } from "vitest";
import type { DrawingSelectorEntity } from "@app/common/features/page-interactions/types";
import type { PDFPageView } from "@/features/annotations/types";
import {
  registerViewerAnnotationIntegration,
  unregisterViewerAnnotationIntegration,
  type ViewerAnnotationIntegration,
} from "@/features/core/utils/viewer-annotation-integration";
import { keyDown, primaryModifier } from "./test-highlighting-tooltip";
import { setupTooltipApp } from "./test-tooltip-app";

type TooltipApp = Awaited<ReturnType<typeof setupTooltipApp>>;

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

const shownColor = ({ globalLogic }: TooltipApp, id: string) =>
  (globalLogic.state.contentEntities[id] as { color?: number } | undefined)
    ?.color;

async function setupClickedHighlight() {
  const app = await setupTooltipApp();
  const ids = await app.highlight("Selected words");
  await app.tooltip.handleHighlightClick({ contentId: ids.selectorId });
  return {
    ...app,
    ...ids,
    app,
    pageColor: () =>
      app.uiServices.annotations
        .findHighlightsByContentId(ids.selectorId)
        .map((element) => element.getAttribute("style")),
    storedColor: async () =>
      (await app.storedHighlights()).find(({ id }) => id === ids.selectorId)
        ?.color,
  };
}

/** A PDF viewer with one page, whose PDF space is the space of the screen. */
function showPdfPage(): void {
  const page = document.createElement("div");
  document.body.append(page);
  vi.spyOn(page, "getBoundingClientRect").mockReturnValue({
    width: 400,
    height: 400,
  } as DOMRect);
  const viewport = {
    convertToViewportPoint: (x: number, y: number) => [x, y],
    convertToPdfPoint: (x: number, y: number) => [x, y],
  };
  const integration: ViewerAnnotationIntegration = {
    viewerKey: "test",
    anchor: async () => ({
      anchor: page,
      shape: { type: "rect", left: 0, top: 0, right: 1, bottom: 1 },
      coordinates: "anchor",
    }),
    describe: async () => [],
    resolvePdfPageView: () => ({ div: page, viewport }) as never as PDFPageView,
  };
  registerViewerAnnotationIntegration(integration);
  onTestFinished(() => unregisterViewerAnnotationIntegration(integration));
}

async function setupDrawing() {
  const app = await setupTooltipApp();
  const { sql, firstUser, globalLogic, uiServices } = app;
  showPdfPage();
  const at = (x: number) => ({
    opacity: 1,
    strokes: [
      {
        width: 2,
        points: [
          { x, y: 10 },
          { x: x + 10, y: 20 },
        ],
      },
    ],
  });
  const positionAt = (x: number) => ({
    selectors: [
      { type: "PageSelector", index: 0 },
      {
        type: "ShapeSelector",
        shape: { type: "rect", left: x, top: 10, right: x + 10, bottom: 20 },
      },
    ],
  });
  const drawing = {
    id: crypto.randomUUID(),
    type: "selector",
    selector_type: "drawing",
    target_id: globalLogic.state.currentContentEntity,
    user_id: firstUser.id,
    color: 1,
    pageStart: 1,
    pageEnd: 1,
    drawing: at(10),
    position: positionAt(10),
  } as unknown as DrawingSelectorEntity;
  const { id, type: _type, ...metadata } = drawing;
  await sql.query(
    "insert into public.content_entities (id, type, metadata, user_id) values ($1, 'selector', $2, $3)",
    [id, JSON.stringify(metadata), firstUser.id],
  );
  await sql.query(
    "insert into public.user_content_entities (user_id, content_id, content_type) values ($1, $2, 'selector')",
    [firstUser.id, id],
  );
  globalLogic.addContentEntitiesToCache([drawing]);
  await globalLogic.plugins.highlightAnchoring.renderHighlights([drawing]);
  const clickDrawing = () =>
    app.tooltip.handleHighlightClick({ contentId: id });
  await clickDrawing();
  const mark = () => uiServices.annotations.findHighlightsByContentId(id)[0];
  /** The place of the first point. The mark has an edge of 10 pixels. */
  const shownPlace = () => Number.parseFloat(mark().style.left) + 10;
  return {
    ...app,
    id,
    at,
    positionAt,
    clickDrawing,
    shownPlace,
    drag: (x: number) => {
      const element = mark();
      const clientX = x - shownPlace();
      for (const [type, init] of [
        ["pointerdown", {}],
        ["pointermove", { clientX }],
        ["pointerup", { clientX }],
      ] as const) {
        element.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: 1,
            pointerType: "mouse",
            ...init,
          }),
        );
      }
    },
    shown: () => globalLogic.state.contentEntities[id],
    stored: async () => {
      const { rows } = await sql.query<{ metadata: Record<string, unknown> }>(
        "select metadata from public.content_entities where id = $1",
        [id],
      );
      return rows[0].metadata;
    },
  };
}

it("shows the stored color again after a color change fails", async () => {
  const { tooltip, selectorId, pageColor, storedColor, app } =
    await setupClickedHighlight();
  const before = pageColor();
  const updates = app.holdUpdates();

  const changing = tooltip.selectColor(3);
  expect(shownColor(app, selectorId)).toBe(3);
  expect(pageColor()).not.toEqual(before);
  await expect.poll(() => updates.length).toBe(1);
  updates[0].fail();
  await changing;

  expect(await storedColor()).toBe(1);
  expect(shownColor(app, selectorId)).toBe(1);
  expect(pageColor()).toEqual(before);
  expect(app.errors).toEqual(["Could not save the highlight color."]);
}, 30_000);

it("stores the last of two quick color changes", async () => {
  const { tooltip, selectorId, storedColor, app } =
    await setupClickedHighlight();
  const updates = app.holdUpdates();

  const first = tooltip.selectColor(2);
  const second = tooltip.selectColor(3);
  await settle();
  // A second request that is already on its way can overtake the first.
  if (updates[1]) {
    updates[1].release();
    await second;
  }
  updates[0].release();
  await first;
  await expect.poll(() => updates.length).toBe(2);
  updates[1].release();
  await second;

  expect(await storedColor()).toBe(3);
  expect(shownColor(app, selectorId)).toBe(3);
  expect(app.errors).toEqual([]);
}, 30_000);

it("shows the color of the first change after the second one fails", async () => {
  const { tooltip, selectorId, storedColor, app } =
    await setupClickedHighlight();
  const updates = app.holdUpdates();

  const first = tooltip.selectColor(2);
  const second = tooltip.selectColor(3);
  await expect.poll(() => updates.length).toBeGreaterThan(0);
  updates[0].release();
  await first;
  await expect.poll(() => updates.length).toBe(2);
  updates[1].fail();
  await second;

  expect(await storedColor()).toBe(2);
  expect(shownColor(app, selectorId)).toBe(2);
}, 30_000);

it.each([
  { name: "after a color change that is stored", fails: false, errors: [] },
  {
    name: "after a color change that fails",
    fails: true,
    errors: ["Could not save the highlight color."],
  },
])(
  "deletes a highlight $name",
  async ({ fails, errors }) => {
    const { tooltip, selectorId, noteId, app } = await setupClickedHighlight();
    const updates = app.holdUpdates();

    const changing = tooltip.selectColor(2);
    await expect.poll(() => updates.length).toBe(1);
    const deleting = tooltip.deleteHighlight();
    await settle();
    expect(await app.storedIds()).toContain(selectorId);
    if (fails) updates[0].fail();
    else updates[0].release();
    await Promise.all([changing, deleting]);

    expect(await app.storedIds()).toEqual([]);
    expect(app.globalLogic.state.contentEntities[selectorId]).toBeUndefined();
    expect(app.globalLogic.state.contentEntities[noteId]).toBeUndefined();
    expect(app.errors).toEqual(errors);
  },
  30_000,
);

it("does not send a waiting color change for the next account", async () => {
  const { tooltip, globalLogic, storedColor, app } =
    await setupClickedHighlight();
  const updates = app.holdUpdates();

  const first = tooltip.selectColor(2);
  const second = tooltip.selectColor(3);
  await expect.poll(() => updates.length).toBeGreaterThan(0);
  await app.switchTo(app.second);
  globalLogic.acceptAuthenticatedUser(app.secondUser);
  updates[0].fail();
  await settle();
  for (const { release } of updates) release();
  await Promise.all([first, second]);

  expect(updates).toHaveLength(1);
  expect(await storedColor()).toBe(1);
  expect(app.errors).toEqual([]);
}, 30_000);

it("forgets the undone highlights that the close of the tooltip deleted", async () => {
  const app = await setupTooltipApp();
  const { tooltip, globalLogic } = app;
  const { noteId } = await app.highlight("Selected words");
  keyDown("z", primaryModifier());
  expect(tooltip.state.pendingDeletes).toHaveLength(1);

  await tooltip.cleanup();
  await expect.poll(app.storedIds).not.toContain(noteId);
  await vi.waitFor(() =>
    expect(globalLogic.state.contentEntities[noteId]).toBeUndefined(),
  );
  await tooltip.initialize();

  expect(tooltip.state.pendingDeletes).toEqual([]);
  expect(tooltip.state.isUndoTooltipVisible).toBe(false);
  expect(app.errors).toEqual([]);
}, 30_000);

it.each(["at the close", "just before the close"])(
  "shows an undone highlight again when the server refuses its delete %s",
  async (start) => {
    const app = await setupTooltipApp();
    const { tooltip, globalLogic, uiServices } = app;
    const { noteId, selectorId } = await app.highlight("Selected words");
    const marks = () =>
      uiServices.annotations.findHighlightsByContentId(selectorId);
    await app.refuseDelete(noteId);
    keyDown("z", primaryModifier());
    expect(marks()).toHaveLength(0);

    if (start === "just before the close") tooltip.executeImmediateDelete();
    await tooltip.cleanup();
    await expect
      .poll(() => app.errors)
      .toEqual(["Could not delete highlights."]);
    await expect.poll(marks).not.toHaveLength(0);
    expect(globalLogic.state.contentEntities[noteId]).toBeDefined();
    expect(await app.storedIds()).toContain(noteId);

    // The person can undo it again after the toolbar opens.
    await tooltip.initialize();
    expect(tooltip.state.pendingDeletes).toEqual([]);
    keyDown("z", primaryModifier());
    expect(tooltip.state.pendingDeletes).toEqual([
      expect.objectContaining({ noteId }),
    ]);
    expect(marks()).toHaveLength(0);
  },
  30_000,
);

it.each(["color first", "move first"])(
  "stores the color and the place of a drawing (%s)",
  async (order) => {
    const app = await setupDrawing();
    const updates = app.holdRequests("POST", ["update_owned_selector"]);
    const changeColor = () => app.tooltip.selectColor(3);
    let coloring: Promise<void>;
    if (order === "color first") {
      coloring = changeColor();
      app.drag(70);
    } else {
      app.drag(70);
      // The drag closes the toolbar, so the person clicks the drawing again.
      await app.clickDrawing();
      coloring = changeColor();
    }
    for (const index of [0, 1]) {
      await expect.poll(() => updates.length).toBeGreaterThan(index);
      updates[index].release();
    }
    await coloring;

    const expected = { color: 3, drawing: app.at(70) };
    await expect.poll(app.stored).toMatchObject(expected);
    await expect.poll(app.shown).toMatchObject(expected);
    expect(app.shownPlace()).toBe(70);
    expect(app.errors).toEqual([]);
  },
  30_000,
);

it("stores the whole new place of a drawing and keeps a color from another device", async () => {
  const app = await setupDrawing();
  const before = await app.stored();
  await app.sql.query(
    "update public.content_entities set metadata = jsonb_set(metadata, '{color}', '2') where id = $1",
    [app.id],
  );
  expect(await app.stored()).toEqual({ ...before, color: 2 });

  app.drag(70);

  await expect.poll(app.stored).toEqual({
    ...before,
    color: 2,
    drawing: app.at(70),
    position: app.positionAt(70),
  });
  expect(app.errors).toEqual([]);
}, 30_000);

it("reports a failed move of a drawing and keeps its stored place", async () => {
  const app = await setupDrawing();
  const updates = app.holdRequests("POST", ["update_owned_selector"]);

  app.drag(70);
  app.drag(90);
  expect(app.shownPlace()).toBe(90);
  await expect.poll(() => updates.length).toBeGreaterThan(0);
  updates[0].fail();
  await settle();
  for (const { release } of updates) release();

  await expect
    .poll(() => app.errors)
    .toEqual(Array(2).fill("Failed to move drawing. Please try again."));
  expect((await app.stored()).drawing).toEqual(app.at(10));
  expect(app.shown()).toMatchObject({ drawing: app.at(10) });
  await expect.poll(app.shownPlace).toBe(10);
}, 30_000);
