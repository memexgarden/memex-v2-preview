// @vitest-environment jsdom
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderInApp } from "@/features/core/logic/use-logic-test-app";
import { OverlayEnvironmentProvider } from "@/features/core/ui/components/overlay";
import {
  Menu,
  MenuItem,
  MenuPopup,
} from "@/features/core/ui/components/responsive-menu";
import { LazyTooltip } from "./index";

beforeEach(() => {
  // jsdom has no media queries; a desktop matches no phone query.
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const tooltips = () =>
  [...document.querySelectorAll('[data-slot="tooltip-popup"]')].map(
    (popup) => popup.textContent,
  );

function Themes() {
  return ["Light theme", "Dark theme"].map((label) => (
    <LazyTooltip
      key={label}
      render={<button type="button" aria-label={label} />}
      content={label}
    />
  ));
}

function renderThemes(isInMenu: boolean) {
  const opener = document.createElement("button");
  document.body.append(opener);
  opener.focus();
  renderInApp(
    <OverlayEnvironmentProvider anchor={document.body}>
      {isInMenu ? (
        <Menu open modal={false}>
          <MenuPopup anchor={opener}>
            <MenuItem>Log out</MenuItem>
            <Themes />
          </MenuPopup>
        </Menu>
      ) : (
        <Themes />
      )}
    </OverlayEnvironmentProvider>,
  );
}

const button = (name: string) => screen.getByRole("button", { name });

it("shows no tooltip for the focus that a menu sets as it opens, only for the person's own", async () => {
  renderThemes(true);
  await waitFor(() =>
    expect(document.activeElement).toBe(button("Light theme")),
  );
  expect(tooltips()).toEqual([]);

  act(() => button("Dark theme").focus());
  await waitFor(() => expect(tooltips()).toEqual(["Dark theme"]));
  act(() => button("Light theme").focus());
  await waitFor(() => expect(tooltips()).toEqual(["Light theme"]));
});

it("shows the tooltip of a focused button outside a menu", async () => {
  renderThemes(false);
  act(() => button("Light theme").focus());
  await waitFor(() => expect(tooltips()).toEqual(["Light theme"]));
});
