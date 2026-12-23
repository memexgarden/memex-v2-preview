// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../../tests/index.js";
import { FrontendAppProvider } from "../../frontend-app-context";
import {
  OverlayEnvironmentProvider,
  useOverlay,
  type OverlayBindingOptions,
  type OverlayEnvironmentAnchor,
} from "./index";

beforeEach(() => {
  // jsdom reports no document focus once the focused element is removed.
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const app = createApp({
  fetch: () => Promise.reject(new Error("These tests send no requests")),
});

/** What a React root of the app provides. */
function Root({
  anchor,
  children,
}: {
  anchor: OverlayEnvironmentAnchor;
  children: ReactNode;
}) {
  return (
    <FrontendAppProvider app={app}>
      <OverlayEnvironmentProvider anchor={anchor}>
        {children}
      </OverlayEnvironmentProvider>
    </FrontendAppProvider>
  );
}

interface PopupOptions extends OverlayBindingOptions {
  /** Keeps the popup in the page after it closed, as a close animation does. */
  keepMounted?: boolean;
}

function Popup({ keepMounted, ...options }: PopupOptions) {
  const overlay = useOverlay(options);
  return options.isOpen || keepMounted ? (
    <div {...overlay.popupProps}>
      <button data-testid="inside">Inside</button>
    </div>
  ) : null;
}

/** Renders one overlay under `anchor` and returns functions that drive it. */
function setup(options: PopupOptions = {}, anchor?: OverlayEnvironmentAnchor) {
  const region = document.createElement("div");
  const target = anchor ?? region;
  if (!anchor) document.body.append(region);
  const view = (isOpen: boolean) => (
    <Root anchor={target}>
      <Popup onClose={() => undefined} {...options} isOpen={isOpen} />
    </Root>
  );
  const container = document.createElement("div");
  target.append(container);
  const { rerender } = render(view(false), { container });
  return {
    container,
    region: target,
    open: () => act(async () => rerender(view(true))),
    close: () => act(async () => rerender(view(false))),
    inside: () =>
      container.querySelector<HTMLElement>('[data-testid="inside"]')!,
  };
}

function addButton(parent: ParentNode = document.body): HTMLButtonElement {
  const button = document.createElement("button");
  parent.append(button);
  return button;
}

function addShadowRoot(
  parent: ParentNode = document.body,
  mode: ShadowRootMode = "open",
): ShadowRoot {
  const host = document.createElement("div");
  parent.append(host);
  return host.attachShadow({ mode });
}

describe("overlay focus", () => {
  it("returns focus to the element that had it before the overlay opened", async () => {
    const opener = addButton();
    const overlay = setup();
    opener.focus();
    await overlay.open();
    overlay.inside().focus();
    await overlay.close();
    expect(document.activeElement).toBe(opener);
  });

  it("keeps the focus that the user moved out of the overlay", async () => {
    const opener = addButton();
    const other = addButton();
    const overlay = setup();
    opener.focus();
    await overlay.open();
    other.focus();
    await overlay.close();
    expect(document.activeElement).toBe(other);
  });

  it("does not return focus when the owner turned it off", async () => {
    const opener = addButton();
    const overlay = setup({ restoreFocus: false });
    opener.focus();
    await overlay.open();
    overlay.inside().focus();
    await overlay.close();
    expect(document.activeElement).toBe(document.body);
  });

  it("returns focus from a shadow root inside the overlay", async () => {
    const opener = addButton();
    const overlay = setup({ keepMounted: true });
    opener.focus();
    await overlay.open();
    addButton(addShadowRoot(overlay.inside().parentElement!)).focus();
    await overlay.close();
    expect(document.activeElement).toBe(opener);
  });

  it("returns focus to an opener inside the shadow root of a component", async () => {
    const component = addShadowRoot();
    const opener = addButton(component);
    const overlay = setup();
    opener.focus();
    await overlay.open();
    overlay.inside().focus();
    await overlay.close();
    expect(component.activeElement).toBe(opener);
  });

  it("does not take an element of the overlay itself as the opener", async () => {
    const overlay = setup({ keepMounted: true });
    const inside = overlay.inside();
    inside.focus();
    await overlay.open();
    const focus = vi.spyOn(inside, "focus");
    await overlay.close();
    expect(focus).not.toHaveBeenCalled();
  });

  it("leaves focus alone while another overlay that does not hold the opener is open", async () => {
    const opener = addButton();
    const below = setup();
    const above = setup();
    opener.focus();
    await below.open();
    await above.open();
    below.inside().focus();
    const focus = vi.spyOn(opener, "focus");
    await below.close();
    expect(focus).not.toHaveBeenCalled();
    await above.close();
    expect(document.activeElement).toBe(opener);
  });
});

describe("overlay focus on a host page", () => {
  it("does not return focus to an element of the page", async () => {
    const pageField = addButton();
    const shadowRoot = addShadowRoot();
    const overlay = setup({}, shadowRoot);
    pageField.focus();
    await overlay.open();
    overlay.inside().focus();
    const focus = vi.spyOn(pageField, "focus");
    await overlay.close();
    expect(focus).not.toHaveBeenCalled();
  });

  it("returns focus to an opener in the shadow root of Memex", async () => {
    const shadowRoot = addShadowRoot();
    const opener = addButton(shadowRoot);
    const overlay = setup({}, shadowRoot);
    opener.focus();
    await overlay.open();
    overlay.inside().focus();
    await overlay.close();
    expect(shadowRoot.activeElement).toBe(opener);
  });

  it("returns focus to an opener in a closed shadow root", async () => {
    const shadowRoot = addShadowRoot(document.body, "closed");
    const opener = addButton(shadowRoot);
    const overlay = setup({ keepMounted: true }, shadowRoot);
    opener.focus();
    await overlay.open();
    overlay.inside().focus();
    await overlay.close();
    expect(shadowRoot.activeElement).toBe(opener);
  });

  it("returns focus to a marked Memex control in the page", async () => {
    const wrapper = document.createElement("div");
    wrapper.dataset.memexButton = "true";
    document.body.append(wrapper);
    const opener = addButton(wrapper);
    const overlay = setup({ documentSurface: "injected" });
    opener.focus();
    await overlay.open();
    overlay.inside().focus();
    await overlay.close();
    expect(document.activeElement).toBe(opener);
  });

  it("returns focus to an opener in the element that Memex renders into", async () => {
    const overlay = setup({ documentSurface: "injected" });
    const opener = addButton(overlay.region);
    opener.focus();
    await overlay.open();
    overlay.inside().focus();
    await overlay.close();
    expect(document.activeElement).toBe(opener);
  });

  it("does not take the whole page as the element that Memex renders into", async () => {
    const pageField = addButton();
    const overlay = setup({ documentSurface: "injected" }, document.body);
    pageField.focus();
    await overlay.open();
    overlay.inside().focus();
    const focus = vi.spyOn(pageField, "focus");
    await overlay.close();
    expect(focus).not.toHaveBeenCalled();
  });
});

function addFrame(parent: Element): HTMLIFrameElement {
  parent.insertAdjacentHTML("beforeend", "<iframe></iframe>");
  return parent.lastElementChild as HTMLIFrameElement;
}

function pressEscape(frame: HTMLIFrameElement): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    frame.contentDocument!.body.dispatchEvent(event);
  });
  return event;
}

describe("Escape in a frame", () => {
  it("closes the overlay from a frame and from a frame in that frame", async () => {
    const onClose = vi.fn();
    const frame = addFrame(document.body);
    const nested = addFrame(frame.contentDocument!.body);
    const overlay = setup({ onClose });
    await overlay.open();
    expect(pressEscape(frame).defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    pressEscape(nested);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("closes the overlay from a frame that loads while it is open", async () => {
    const onClose = vi.fn();
    const overlay = setup({ onClose });
    await overlay.open();
    const frame = addFrame(document.body);
    act(() => {
      frame.dispatchEvent(new Event("load"));
    });
    pressEscape(frame);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores a frame after the overlay closed", async () => {
    const onClose = vi.fn();
    const frame = addFrame(document.body);
    const overlay = setup({ onClose });
    await overlay.open();
    await overlay.close();
    expect(pressEscape(frame).defaultPrevented).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes only the top overlay", async () => {
    const onCloseBelow = vi.fn();
    const onCloseAbove = vi.fn();
    const frame = addFrame(document.body);
    const below = setup({ onClose: onCloseBelow });
    const above = setup({ onClose: onCloseAbove });
    await below.open();
    await above.open();
    pressEscape(frame);
    expect(onCloseBelow).not.toHaveBeenCalled();
    expect(onCloseAbove).toHaveBeenCalledTimes(1);
  });

  it("listens to the frames of the overlay on a host page, not to the frames of the page", async () => {
    const onClose = vi.fn();
    const pageFrame = addFrame(document.body);
    const overlay = setup({ onClose, documentSurface: "injected" });
    await overlay.open();
    const ownFrame = addFrame(overlay.inside().parentElement!);
    act(() => {
      ownFrame.dispatchEvent(new Event("load"));
    });
    expect(pressEscape(pageFrame).defaultPrevented).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    pressEscape(ownFrame);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
