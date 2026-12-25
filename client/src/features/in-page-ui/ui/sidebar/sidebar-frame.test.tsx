// @vitest-environment jsdom
import { cleanup, screen } from "@testing-library/react";
import { type ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderInApp } from "@/features/core/logic/use-logic-test-app";
import { ExtUIContext } from "@/features/core/live/ui/context-provider";
import { SidebarFrame, type SidebarFrameProps } from "./sidebar-frame";

afterEach(cleanup);

const ServerUpdateNotice = () => null;

type UIContext = ComponentProps<typeof ExtUIContext.Provider>["value"];

/** Whether the keyboard can reach a button inside the sidebar. */
function canReachButton(frame: Partial<SidebarFrameProps>): boolean {
  renderInApp(
    <ExtUIContext.Provider
      value={
        {
          uiCapabilities: { selfHosting: { ServerUpdateNotice } },
        } as unknown as UIContext
      }
    >
      <SidebarFrame
        isSidebarOpen={false}
        isTagPickerSidebarOpen={false}
        shouldShowMobileActionBarRail={false}
        isObsidianHost={false}
        isDocumentFlowSidepanel={false}
        useMobileActionBarLayout={false}
        useMobileOverlaySidebarLayout={false}
        isResizing={false}
        width={410}
        minWidth={410}
        canResizeFromKeyboard={false}
        onResizeKeyDown={vi.fn()}
        onResizeStart={vi.fn()}
        isFloating={false}
        {...frame}
      >
        <button type="button">Show notes</button>
      </SidebarFrame>
    </ExtUIContext.Provider>,
  );
  return screen.getByText("Show notes").closest("[inert]") === null;
}

const phone = {
  useMobileActionBarLayout: true,
  useMobileOverlaySidebarLayout: true,
};

describe("the keyboard and the sidebar's buttons", () => {
  it.each([
    ["narrow", phone],
    ["docked", {}],
    ["floating", { isFloating: true }],
  ])("reaches them only while the %s sidebar is open", (_layout, layout) => {
    expect(canReachButton(layout)).toBe(false);
    cleanup();
    expect(canReachButton({ ...layout, isSidebarOpen: true })).toBe(true);
  });

  it("reaches the buttons of the rail that stays beside the page", () => {
    expect(
      canReachButton({ ...phone, shouldShowMobileActionBarRail: true }),
    ).toBe(true);
  });
});
