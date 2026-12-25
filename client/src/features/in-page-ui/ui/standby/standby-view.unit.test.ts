// @vitest-environment happy-dom
// @vitest-environment-options {"url": "https://en.wikipedia.org/wiki/Hypertext"}
import { expect, it, onTestFinished, vi } from "vitest";
import { StandbyView } from "./standby-view";
import { setupStandby } from "./test-in-page-standby";

/** Counted from the bottom right corner of the window, where the button is. */
const placeInCorner = (fromRight: number, fromBottom: number) => ({
  clientX: window.innerWidth - fromRight,
  clientY: window.innerHeight - fromBottom,
});

const movePointer = (fromRight: number, fromBottom: number) =>
  document.body.dispatchEvent(
    new MouseEvent("mousemove", {
      ...placeInCorner(fromRight, fromBottom),
      bubbles: true,
    }),
  );

/**
 * A standby whose real corner button the pointer came to during its slide.
 * The button then moved on, away from the pointer.
 */
async function setupHoveredButton() {
  const view = new StandbyView(window, "chrome-extension://memex/logo.svg");
  onTestFinished(() => view.remove());
  const standby = await setupStandby({ shownTrigger: view });
  view.connect(standby.logic);
  await vi.waitFor(() => expect(standby.logic.state.isPageUnsaved).toBe(true));

  const button = document
    .querySelector("#memex-in-page-standby-host")
    ?.shadowRoot?.querySelector("button");
  if (!button) throw new Error("The standby shows no corner button");
  button.dispatchEvent(new MouseEvent("mouseenter", placeInCorner(24, 25)));
  button.getBoundingClientRect = () =>
    new DOMRect(window.innerWidth - 57, window.innerHeight - 41, 32, 32);
  button.dispatchEvent(new MouseEvent("mouseleave", placeInCorner(24, 25)));
  expect(standby.starts).toHaveLength(1);
  return { ...standby, view };
}

it("opens the actions for a resting pointer that the button slid away from", async () => {
  const { view, showUi, received } = await setupHoveredButton();
  view.release();
  showUi();
  expect(received).toEqual([{ type: "sidebarOpen", mode: "ribbon" }]);
});

it.each([
  ["to the page, before the UI replaced the button", 400, 25, true],
  ["to the page, after the UI replaced the button", 400, 25, false],
  // The actions would open below the pointer, and stay open.
  ["above the actions", 24, 70, false],
])(
  "does not open the actions when the pointer left %s",
  async (_place, fromRight, fromBottom, leavesFirst) => {
    const { view, showUi, received } = await setupHoveredButton();
    if (leavesFirst) movePointer(fromRight, fromBottom);
    view.release();
    if (!leavesFirst) movePointer(fromRight, fromBottom);
    showUi();
    expect(received).toEqual([]);
  },
);

it("does not open the actions when the pointer left the window", async () => {
  const { view, showUi, received } = await setupHoveredButton();
  view.release();
  document.documentElement.dispatchEvent(new MouseEvent("mouseleave"));
  showUi();
  expect(received).toEqual([]);
});
