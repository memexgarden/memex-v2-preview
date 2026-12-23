import { describe, expect, it } from "vitest";
import { readNativeMessage } from "./native-message";

const PAGE_CONTEXT = "MEMEX_MOBILE_SIDEBAR_PAGE_CONTEXT";
const HELPER_READY = "MEMEX_MOBILE_SIDEBAR_PAGE_HELPER_READY";
const COMMAND = "MEMEX_MOBILE_SIDEBAR_COMMAND";
const PANEL = "MEMEX_MOBILE_SIDEBAR_PANEL";

describe("readNativeMessage", () => {
  it("reads a page context only when all its fields are correct", () => {
    const context = { documentKey: "document-1", url: null, title: null };
    expect(readNativeMessage({ type: PAGE_CONTEXT, context })).toEqual({
      kind: "pageContext",
      context,
    });
    for (const wrong of [
      { ...context, documentKey: 1 },
      { ...context, url: 1 },
      { ...context, title: 1 },
      null,
    ]) {
      expect(
        readNativeMessage({ type: PAGE_CONTEXT, context: wrong }),
      ).toBeNull();
    }
  });

  it("reads the page helper's start only with its document", () => {
    expect(
      readNativeMessage({ type: HELPER_READY, documentKey: "document-1" }),
    ).toEqual({ kind: "pageHelperReady", documentKey: "document-1" });
    expect(readNativeMessage({ type: HELPER_READY })).toBeNull();
  });

  it("drops the unknown options of a command", () => {
    expect(
      readNativeMessage({
        type: COMMAND,
        action: "menu",
        selectorId: 1,
        triggerViewportY: "0.4",
      }),
    ).toEqual({
      kind: "command",
      action: "menu",
      selectorId: undefined,
      triggerViewportY: undefined,
    });
  });

  it("reads only the close request of the panel", () => {
    expect(readNativeMessage({ type: PANEL, request: "close" })).toEqual({
      kind: "panelClosed",
    });
    expect(readNativeMessage({ type: PANEL, request: "open" })).toBeNull();
    expect(readNativeMessage("close")).toBeNull();
  });
});
