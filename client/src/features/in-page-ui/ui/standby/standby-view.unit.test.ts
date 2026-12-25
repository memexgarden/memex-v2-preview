// @vitest-environment happy-dom
// @vitest-environment-options {"url": "https://en.wikipedia.org/wiki/Hypertext"}
import { expect, it, onTestFinished, vi } from "vitest";
import { StandbyView } from "./standby-view";
import { setupStandby } from "./test-in-page-standby";

const ON_BUTTON = { clientX: 1000, clientY: 740 };
const BESIDE_BUTTON = { clientX: 940, clientY: 740 };

/** A standby whose real corner button the pointer just came to. */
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
  // The test page has no layout, and a removed element has no box.
  button.getBoundingClientRect = () =>
    button.isConnected ? new DOMRect(984, 728, 32, 32) : new DOMRect();
  button.dispatchEvent(new MouseEvent("mouseenter", ON_BUTTON));
  expect(standby.starts).toHaveLength(1);
  return { ...standby, view };
}

const movePointer = (place: { clientX: number; clientY: number }) =>
  document.body.dispatchEvent(
    new MouseEvent("mousemove", { ...place, bubbles: true }),
  );

it("opens the actions when the UI replaced the button under a resting pointer", async () => {
  const { view, showUi, received } = await setupHoveredButton();
  view.release();
  showUi();
  expect(received).toEqual([{ type: "sidebarOpen", mode: "ribbon" }]);
});

it.each([
  ["before the UI replaced the button", true],
  ["after the UI replaced the button", false],
])(
  "does not open the actions when the pointer left %s",
  async (_moment, leavesFirst) => {
    const { view, showUi, received } = await setupHoveredButton();
    if (leavesFirst) movePointer(BESIDE_BUTTON);
    view.release();
    if (!leavesFirst) movePointer(BESIDE_BUTTON);
    showUi();
    expect(received).toEqual([]);
  },
);

it("does not open the actions when the pointer left the page", async () => {
  const { view, showUi, received } = await setupHoveredButton();
  view.release();
  document.documentElement.dispatchEvent(new MouseEvent("mouseleave"));
  showUi();
  expect(received).toEqual([]);
});
