// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resultCardShrinkMeasurementCache } from "./card-measurement";
import {
  annotation,
  mountResultCard,
  setHeights,
} from "./test-result-card-shell";

const pending = {
  isShrinkMeasurementPending: true,
  isShrinkable: false,
  shrunkTextHeight: null,
  naturalCardHeight: null,
};
const settled = { ...pending, isShrinkMeasurementPending: false };
const KEY = "card:320";

beforeEach(() => {
  resultCardShrinkMeasurementCache.clear();
});

const mountFrames = async (
  inputs: Parameters<typeof mountResultCard>[0] = {},
) => {
  const frames = new Map<number, FrameRequestCallback>();
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) => {
    frames.set(frames.size + 1, frame);
    return frames.size;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
    frames.delete(id);
  });
  const card = await mountResultCard(inputs);
  return {
    ...card,
    frames,
    runFrames: () => {
      const current = [...frames.values()];
      frames.clear();
      for (const frame of current) frame(0);
    },
  };
};

describe("shrink measurement of the whole card text", () => {
  it.each([
    { name: "short text", text: 100, content: 120, natural: 200 },
    { name: "long text", text: 400, content: 420, shrunk: 150 },
    {
      name: "short text above a collapsed card with more content",
      text: 100,
      content: 400,
      nestedOverflow: 60,
      shrunk: 150,
    },
    {
      name: "a quoted post",
      text: 100,
      content: 120,
      nested: true,
      shrunk: 150,
    },
  ])("measures $name and remembers it for the next mount", async (sizes) => {
    const { logic, card, find } = await mountResultCard();
    expect(logic.state).toMatchObject(pending);
    setHeights(find("text"), { content: sizes.text });
    setHeights(find("content"), { content: sizes.content });
    find("plain").dataset.resultCardFixedCollapsedHeight = "150";
    find("content").append(find("plain"));
    setHeights(find("plain"), { content: 150 + (sizes.nestedOverflow ?? 0) });
    setHeights(card, { content: 200 });
    const measured = {
      isShrinkMeasurementPending: false,
      isShrinkable: sizes.shrunk != null,
      shrunkTextHeight: sizes.shrunk ?? null,
      naturalCardHeight: sizes.natural ?? null,
    };
    logic.measureShrinkability({
      entityType: "youtube",
      hasMedia: false,
      hasNestedMediaExpansion: sizes.nested,
      measurementKey: KEY,
    });
    expect(logic.state).toMatchObject(measured);
    expect(card.dataset.resultCardMeasuringShrink).toBeUndefined();

    const next = await mountResultCard({
      initialShrinkMeasurement: {
        shrinkMode: "none",
        measurementKey: KEY,
        hasNestedMediaExpansion: false,
      },
    });
    expect(next.logic.state).toMatchObject(measured);
    resultCardShrinkMeasurementCache.clear();
    expect(next.logic.prepareShrinkMeasurement(KEY)).toBe(false);
  });

  it("measures a card without text by its natural height", async () => {
    const { logic, card } = await mountResultCard();
    logic.setTextContentElement(null);
    setHeights(card, { content: 90 });
    logic.measureShrinkability({ entityType: "youtube", hasMedia: true });
    expect(logic.state).toMatchObject({ ...settled, naturalCardHeight: 90 });
  });

  it("measures again only for a new key", async () => {
    const { logic } = await mountResultCard();
    logic.applySynchronousShrinkMeasurement({
      isShrinkable: true,
      measurementKey: KEY,
    });
    resultCardShrinkMeasurementCache.clear();
    expect(logic.prepareShrinkMeasurement(KEY)).toBe(false);
    expect(logic.state.isShrinkable).toBe(true);
    expect(logic.prepareShrinkMeasurement("card:640")).toBe(true);
    expect(logic.state).toMatchObject(pending);
    expect(logic.prepareShrinkMeasurement(KEY)).toBe(true);
    resultCardShrinkMeasurementCache.set("card:960", {
      isShrinkable: true,
      shrunkTextHeight: 150,
    });
    expect(logic.prepareShrinkMeasurement("card:960")).toBe(false);
    expect(logic.state).toMatchObject({
      isShrinkMeasurementPending: false,
      shrunkTextHeight: 150,
    });
    resultCardShrinkMeasurementCache.clear();
    expect(logic.prepareShrinkMeasurement("card:960")).toBe(false);
  });
});

describe("shrink measurement of a text body and a note preview", () => {
  it("compares the text body with its visible height", async () => {
    const { logic, card, find } = await mountResultCard();
    setHeights(card, { content: 180 });
    setHeights(find("text"), { content: 102, visible: 100 });
    logic.measureTextBodyShrinkability({});
    expect(logic.state).toMatchObject({ ...settled, naturalCardHeight: 180 });
    setHeights(find("text"), { content: 103, visible: 100 });
    logic.measureTextBodyShrinkability({});
    expect(logic.state).toMatchObject({ ...settled, isShrinkable: true });
  });

  it("measures each part of a split note preview", async () => {
    const { logic, find } = await mountResultCard({ entity: annotation });
    find("text").innerHTML =
      '<i data-annotation-split-preview-part="true"></i>';
    const part = find("text").firstElementChild as HTMLElement;
    const measure = () => {
      logic.measureAnnotationPreviewShrinkability({
        hasInlineReferences: false,
        usesSplitPreview: true,
      });
      return logic.state.isShrinkable;
    };
    setHeights(part, { content: 80, visible: 80 });
    expect(measure()).toBe(false);
    setHeights(part, { content: 120, visible: 80 });
    expect(measure()).toBe(true);
  });

  it("measures a note with references against the preview height", async () => {
    const { logic, card } = await mountResultCard({ entity: annotation });
    const measure = (content: number) => {
      setHeights(card, { content });
      logic.measureAnnotationPreviewShrinkability({
        hasInlineReferences: true,
      });
      return logic.state;
    };
    expect(measure(202)).toMatchObject({ ...settled, naturalCardHeight: 202 });
    expect(measure(203)).toMatchObject({ ...settled, isShrinkable: true });
  });

  it("keeps the settled height of a note close to its natural height", async () => {
    const { logic, card } = await mountResultCard({ entity: annotation });
    setHeights(card, { content: 100 });
    logic.settleNaturalCardHeight();
    expect(logic.state).toMatchObject(pending);
    logic.measureTextBodyShrinkability({});
    setHeights(card, { content: 102 });
    logic.settleNaturalCardHeight();
    expect(logic.state.naturalCardHeight).toBe(100);
    setHeights(card, { content: 110 });
    logic.settleNaturalCardHeight();
    expect(logic.state.naturalCardHeight).toBe(110);
  });
});

describe("shrink measurement of a card with a fixed height", () => {
  it("animates from the rendered height to the collapsed height", async () => {
    const card = await mountFrames();
    setHeights(card.card, { content: 400, rendered: 80 });
    card.logic.measureFixedShrinkability({ collapsedHeight: 150 });
    expect(card.logic.state).toMatchObject({
      ...pending,
      animatedCardHeight: 80,
      isCardHeightAnimating: true,
    });
    card.runFrames();
    expect(card.logic.state).toMatchObject({
      isShrinkMeasurementPending: false,
      isShrinkable: true,
      naturalCardHeight: 400,
      animatedCardHeight: 150,
      isCardHeightAnimating: true,
    });
    card.logic.handleCardHeightTransitionEnd("opacity");
    expect(card.logic.state.isCardHeightAnimating).toBe(true);
    card.logic.handleCardHeightTransitionEnd("height");
    expect(card.logic.state).toMatchObject({
      animatedCardHeight: null,
      isCardHeightAnimating: false,
    });
  });

  it("does not animate a note, and stops an animation when the Logic closes", async () => {
    const note = await mountFrames({ entity: annotation });
    setHeights(note.card, { content: 400, rendered: 80 });
    note.logic.measureFixedShrinkability({ collapsedHeight: 150 });
    expect(note.logic.state).toMatchObject({
      isShrinkable: true,
      naturalCardHeight: 400,
      isCardHeightAnimating: false,
    });
    const card = await mountFrames();
    setHeights(card.card, { content: 400, rendered: 80 });
    card.logic.measureFixedShrinkability({ collapsedHeight: 150 });
    expect(card.frames.size).toBe(1);
    await card.logic.cleanup();
    expect(card.frames.size).toBe(0);
  });
});

describe("choice of the measurement", () => {
  const params = {
    resolvedShrinkMode: "none",
    fixedCollapsedHeight: undefined as number | undefined,
    hasNestedMediaExpansion: false,
    shrinkMeasurementKey: KEY,
    hasAnnotationPreviewShrinkMetadata: false,
    hasAnnotationReferencePreview: false,
    hasAnnotationHighlightNotePreview: false,
    hasMedia: false,
  };

  it.each([
    { mode: "none", isShrinkable: true, isCached: true },
    { mode: "text-body", isShrinkable: false, isCached: true },
    { mode: "annotation-preview", isShrinkable: false, isCached: true },
    { mode: "fixed-card", isShrinkable: true, isCached: false },
  ])("measures by the shrink mode $mode", async (expected) => {
    const { logic, card, find } = await mountResultCard({ entity: annotation });
    setHeights(card, { content: 400 });
    setHeights(find("text"), { content: 400, visible: 400 });
    logic.measureCurrentShrinkability({
      ...params,
      resolvedShrinkMode: expected.mode,
    });
    expect(logic.state.isShrinkMeasurementPending).toBe(false);
    expect(logic.state.isShrinkable).toBe(expected.isShrinkable);
    expect(resultCardShrinkMeasurementCache.has(KEY)).toBe(expected.isCached);
  });

  it("marks a changed card as pending, but not one with a known height", async () => {
    const { logic, card } = await mountResultCard({ entity: annotation });
    setHeights(card, { content: 400 });
    const markPending = (changes: Partial<typeof params>) => {
      logic.applySynchronousShrinkMeasurement({ isShrinkable: false });
      logic.handleShrinkMeasurementPending({ ...params, ...changes });
      return logic.state;
    };
    expect(
      markPending({ hasAnnotationPreviewShrinkMetadata: true }),
    ).toMatchObject(settled);
    expect(markPending({ fixedCollapsedHeight: 150 })).toMatchObject({
      isShrinkMeasurementPending: false,
      isShrinkable: true,
    });
    expect(markPending({})).toMatchObject(pending);
    expect(
      markPending({ resolvedShrinkMode: "annotation-preview" }),
    ).toMatchObject(pending);
    logic.measureCurrentShrinkability({
      ...params,
      resolvedShrinkMode: "annotation-preview",
      hasAnnotationPreviewShrinkMetadata: true,
    });
    expect(logic.state).toMatchObject(pending);
  });
});
