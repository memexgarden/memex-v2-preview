// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "@/features/core/tests/index.js";
import { FrontendAppProvider } from "@/features/core/ui/frontend-app-context";
import { OverlayEnvironmentProvider } from "@/features/core/ui/components/overlay";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { ExtUIContext } from "@/features/core/live/ui/context-provider";
import { setupGlobalUILogicTest } from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { lazyResultCardMobileActionSheet } from "@/features/core/live/ui/lazy-ui-modules";
import { isObsidianHostedDashboard } from "@/features/obsidian/utils/hosted-dashboard";
import { ThemeProvider } from "@/features/ui-theme/ui/provider";
import { ResultCard } from "./result-card";
import { testCardRuntime } from "./test-render-markup";
import { video } from "./test-result-card-shell";

const LONG_PRESS_MS = 550;
const touch = { pointerType: "touch", button: 0, clientX: 5, clientY: 5 };
/** The click of a press. A click from the keyboard has no press, so its detail is 0. */
const pressClick = { detail: 1 };
const keyboardClick = { detail: 0 };

const app = createApp({
  fetch: () => Promise.reject(new Error("These tests send no requests")),
});

beforeEach(async () => {
  // The test DOM has no animations and no method that lists them.
  Element.prototype.getAnimations = () => [];
  await lazyResultCardMobileActionSheet.load();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

/** A collapsed card on a phone, with the action sheet that a long press opened. */
async function openSheet() {
  const { globalLogic } = await setupGlobalUILogicTest();
  vi.useFakeTimers();
  const runtime = {
    ...testCardRuntime,
    globalLogic,
    services: { runtimeConfig: { isEmulator: false } },
    uiCapabilities: {
      ...testCardRuntime.uiCapabilities,
      obsidian: { isObsidianHostedDashboard },
    },
  } as unknown as ExtUIContextType;
  const onClick = vi.fn();
  const onOtherControl = vi.fn();
  render(
    <FrontendAppProvider app={app}>
      <ThemeProvider theme="light">
        <OverlayEnvironmentProvider anchor={document.body}>
          <ExtUIContext.Provider value={runtime}>
            <ResultCard
              entity={video}
              deviceInfo={{ isTouchDevice: true } as never}
              dashboardViewType="mobilePhone"
              precalculatedShrinkable
              shrinkMeasurementKey="video"
              onClick={onClick}
            >
              Text of the card
            </ResultCard>
            <button onClick={onOtherControl}>Settings</button>
          </ExtUIContext.Provider>
        </OverlayEnvironmentProvider>
      </ThemeProvider>
    </FrontendAppProvider>,
  );
  const card = document.querySelector<HTMLElement>('[role="article"]')!;
  const sheet = () => document.querySelector('[role="dialog"]');
  fireEvent.pointerDown(card, touch);
  await wait(LONG_PRESS_MS);
  fireEvent.pointerUp(card, touch);
  await wait(1000);
  expect(sheet()).not.toBeNull();
  const backdrop = document.querySelector('[data-slot="drawer-viewport"]')!;
  return { card, sheet, backdrop, onClick, onOtherControl };
}

describe("a press beside the action sheet of a card", () => {
  it("closes the sheet and leaves the card below as it is", async () => {
    const { card, sheet, backdrop } = await openSheet();
    fireEvent.pointerDown(backdrop, touch);
    fireEvent.pointerUp(backdrop, touch);
    fireEvent.click(backdrop, pressClick);
    await wait(1000);
    expect(sheet()).toBeNull();
    expect(card.dataset.resultCardExpanded).toBeUndefined();
  });

  it("does the same when the finger lifts over the card after the sheet is gone", async () => {
    const { card, sheet, backdrop, onClick } = await openSheet();
    fireEvent.pointerDown(backdrop, touch);
    await wait(LONG_PRESS_MS + 100);
    expect(sheet()).toBeNull();
    fireEvent.pointerUp(card, touch);
    fireEvent.click(card, pressClick);
    await wait(1000);
    expect(sheet()).toBeNull();
    expect(card.dataset.resultCardExpanded).toBeUndefined();
    expect(onClick).not.toHaveBeenCalled();
  });

  it("lets the next tap on the card work", async () => {
    const { card, backdrop } = await openSheet();
    // A long press gives no click, so nothing consumes the suppression.
    fireEvent.pointerDown(backdrop, touch);
    await wait(LONG_PRESS_MS + 100);
    fireEvent.pointerDown(card, touch);
    fireEvent.pointerUp(card, touch);
    fireEvent.click(card, pressClick);
    await wait(0);
    expect(card.dataset.resultCardExpanded).toBe("true");
  });

  it("takes neither a keyboard click nor a tap after a drag, which gives no click", async () => {
    const { card, sheet, backdrop, onOtherControl } = await openSheet();
    fireEvent.pointerDown(backdrop, touch);
    fireEvent.pointerMove(backdrop, { ...touch, clientY: 45 });
    fireEvent.pointerUp(backdrop, { ...touch, clientY: 45 });
    await wait(1000);
    expect(sheet()).toBeNull();
    fireEvent.click(screen.getByText("Settings"), keyboardClick);
    expect(onOtherControl).toHaveBeenCalledTimes(1);
    fireEvent.pointerDown(card, touch);
    fireEvent.pointerUp(card, touch);
    fireEvent.click(card, pressClick);
    await wait(0);
    expect(card.dataset.resultCardExpanded).toBe("true");
  });

  it("still takes the click of the press when a click without a press comes first", async () => {
    const { card, sheet, backdrop, onOtherControl } = await openSheet();
    fireEvent.pointerDown(backdrop, touch);
    await wait(LONG_PRESS_MS + 100);
    fireEvent.click(screen.getByText("Settings"), keyboardClick);
    fireEvent.pointerUp(card, touch);
    fireEvent.click(card, pressClick);
    await wait(1000);
    expect(onOtherControl).toHaveBeenCalledTimes(1);
    expect(sheet()).toBeNull();
    expect(card.dataset.resultCardExpanded).toBeUndefined();
  });
});
