// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type {
  DocumentManagerCapability,
  ScrollCapability,
} from "@embedpdf/react-pdf-viewer";
import { trackEmbedPdfDocumentRendered } from "./embedpdf-document-rendered";
import { createRegistry } from "./test-fixtures/embedpdf-fakes";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function createEmitter<T>() {
  const listeners = new Set<(event: T) => void>();
  return {
    listeners,
    on: (listener: (event: T) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit: (event: T) => {
      for (const listener of listeners) {
        listener(event);
      }
    },
  };
}

function setup({ hasTiling = true } = {}) {
  const tiles = createEmitter<{ tiles: Record<number, unknown[]> }>();
  const layout = createEmitter<{ isInitial: boolean }>();
  const failure = createEmitter<unknown>();
  let reports = 0;
  const { cleanups, reportDocumentRendered } = trackEmbedPdfDocumentRendered({
    registry: createRegistry(
      hasTiling ? { tiling: { onTileRendering: tiles.on } } : {},
    ),
    scroll: { onLayoutReady: layout.on } as unknown as ScrollCapability,
    documentManager: {
      onDocumentError: failure.on,
    } as unknown as DocumentManagerCapability,
    onRendered: () => {
      reports += 1;
    },
  });
  return {
    tiles,
    layout,
    failure,
    reportDocumentRendered,
    reports: () => reports,
    stop: () => cleanups.forEach((cleanup) => cleanup()),
  };
}

it("reports once, with the first page image that is ready", () => {
  const { tiles, layout, reports, reportDocumentRendered } = setup();
  layout.emit({ isInitial: true });
  tiles.emit({ tiles: { 0: [{ status: "queued" }] } });
  expect(reports()).toBe(0);
  tiles.emit({ tiles: { 0: [{ status: "queued" }, { status: "ready" }] } });
  expect(reports()).toBe(1);
  vi.advanceTimersByTime(5_000);
  reportDocumentRendered();
  expect(reports()).toBe(1);
});

it("reports two seconds after the first layout when no image is ready", () => {
  const { layout, reports } = setup();
  layout.emit({ isInitial: false });
  vi.advanceTimersByTime(5_000);
  expect(reports()).toBe(0);
  layout.emit({ isInitial: true });
  vi.advanceTimersByTime(1_999);
  expect(reports()).toBe(0);
  vi.advanceTimersByTime(1);
  expect(reports()).toBe(1);
});

it("reports the layout at once without page tiles, and a document that fails to open", () => {
  const plain = setup({ hasTiling: false });
  plain.layout.emit({ isInitial: true });
  expect(plain.reports()).toBe(1);
  const failed = setup();
  failed.failure.emit({});
  expect(failed.reports()).toBe(1);
});

it("stops the wait and every subscription", () => {
  const { tiles, layout, failure, reports, stop } = setup();
  layout.emit({ isInitial: true });
  stop();
  vi.advanceTimersByTime(5_000);
  expect(reports()).toBe(0);
  expect(
    tiles.listeners.size + layout.listeners.size + failure.listeners.size,
  ).toBe(0);
});
