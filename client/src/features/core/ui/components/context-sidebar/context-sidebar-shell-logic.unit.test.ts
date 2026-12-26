// @vitest-environment jsdom
import { expect, it, onTestFinished } from "vitest";
import { ContextSidebarShellLogic } from "./context-sidebar-shell-logic";

/**
 * An open sidebar in a sheet, which stops each press as overlays do. A press
 * sends only its pointer event, like a tap on a text field in a sheet.
 */
function openSidebarInSheet() {
  document.body.innerHTML = `
    <div data-overlay-id="sheet"><aside></aside><p></p></div>
    <div data-overlay-id="menu"><button></button></div>`;
  const find = (selector: string) =>
    document.querySelector<HTMLElement>(selector)!;
  find("[data-overlay-id=sheet]").addEventListener("pointerdown", (event) =>
    event.stopPropagation(),
  );
  let isOpen = true;
  const logic = new ContextSidebarShellLogic({
    initialInputs: {
      width: undefined,
      outsideClickIgnoreSelector: undefined,
      containsHoverBoundaryTarget: () => false,
      onToggleOpen: () => {
        isOpen = !isOpen;
      },
      onMouseLeave: undefined,
      onWidthChange: undefined,
      onResizeStart: undefined,
      onResizeEnd: undefined,
    },
  });
  logic.setContainerElement(find("aside"));
  onTestFinished(logic.listenForOutsidePress());
  return {
    isOpen: () => isOpen,
    press: (selector: string) =>
      find(selector).dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, composed: true }),
      ),
  };
}

it("closes on a press beside it in the same sheet", () => {
  const sidebar = openSidebarInSheet();

  sidebar.press("p");

  expect(sidebar.isOpen()).toBe(false);
});

it("stays open on a press in itself or in an overlay above it", () => {
  const sidebar = openSidebarInSheet();

  sidebar.press("aside");
  sidebar.press("button");

  expect(sidebar.isOpen()).toBe(true);
});
