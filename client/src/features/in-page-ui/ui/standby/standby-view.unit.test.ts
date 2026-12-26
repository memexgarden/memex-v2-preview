import { expect, it, onTestFinished, vi } from "vitest";
import { StandbyView } from "./standby-view";
import { setupStandby } from "./test-in-page-standby";

type SetupOptions = NonNullable<Parameters<typeof setupStandby>[0]>;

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

/** A standby with its real corner button on a page that is not saved. */
async function setupButton(prepare?: SetupOptions["prepare"]) {
  let view!: StandbyView;
  const standby = await setupStandby({
    prepare,
    shownTrigger: () =>
      (view = new StandbyView(window, "chrome-extension://memex/logo.svg")),
  });
  onTestFinished(() => view.remove());
  view.connect(standby.logic);
  await vi.waitFor(() => {
    expect(standby.logic.state.isPageUnsaved).toBe(true);
    expect(standby.logic.state.settings).not.toBeNull();
  });
  const button = document
    .querySelector("#memex-in-page-standby-host")
    ?.shadowRoot?.querySelector("button");
  if (!button) throw new Error("The standby shows no corner button");
  return { ...standby, button, view };
}

/**
 * The pointer came to the corner button during its slide. The button then
 * moved on, away from the pointer.
 */
async function setupHoveredButton() {
  const standby = await setupButton();
  const { button } = standby;
  button.dispatchEvent(new MouseEvent("mouseenter", placeInCorner(24, 25)));
  button.getBoundingClientRect = () =>
    new DOMRect(window.innerWidth - 57, window.innerHeight - 41, 32, 32);
  button.dispatchEvent(new MouseEvent("mouseleave", placeInCorner(24, 25)));
  expect(standby.starts).toHaveLength(1);
  return standby;
}

it.each([
  ["comes close to the button", 60, 60, 1],
  ["is still left of it", 140, 60, 0],
  ["passes below it along the right edge", 20, 110, 0],
])(
  "loads the UI only near the button: the pointer %s",
  async (_place, fromRight, fromTop, starts) => {
    const standby = await setupButton(({ changeInPageUi }) =>
      changeInPageUi("sidebarTrigger", {
        localConfig: { position: "top", size: "medium" },
      }),
    );
    standby.button.getBoundingClientRect = () =>
      new DOMRect(window.innerWidth - 41, 9, 32, 32);
    // The first move brings the button up.
    movePointer(fromRight, window.innerHeight - fromTop);
    movePointer(fromRight, window.innerHeight - fromTop);
    expect(standby.view.isRevealed()).toBe(true);
    expect(standby.starts).toHaveLength(starts);
  },
);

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
