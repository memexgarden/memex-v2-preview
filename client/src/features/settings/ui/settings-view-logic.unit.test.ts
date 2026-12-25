// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SEARCH_RESULT_DATE_LONG_FORMAT,
  SETTINGS_CONFIG,
} from "@app/common/features/users/types";
import { settled, setupSettingsViewLogic } from "./test-settings-view-logic";

const PULSE_CLASS = "settings-search-target-pulse";
const SAVED_HINTS = {
  apiKey: "key***",
  apiKeySecret: "secret***",
  accessToken: "token***",
  accessTokenSecret: "token-secret***",
};

let prefersReducedMotion = false;

beforeEach(() => {
  prefersReducedMotion = false;
  vi.stubGlobal("matchMedia", () => ({ matches: prefersReducedMotion }));
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  // jsdom has no scroll API.
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
    callback();
    return 1;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-hide-scrollbars");
});

function addTarget(parent: HTMLElement, tagName = "div") {
  const target = document.createElement(tagName);
  target.id = "settings-x";
  target.tabIndex = -1;
  parent.append(target);
  return target;
}

const SEARCH_RESULT = {
  id: "settings-x",
  page: "integrations",
  title: "X",
} as const;

describe("SettingsViewLogic search", () => {
  it("opens the page of a result and marks its row until focus leaves", async () => {
    const context = setupSettingsViewLogic();
    await context.logic.initialize();
    const target = addTarget(context.content);

    context.logic.openSearchResult(SEARCH_RESULT);

    expect(context.logic.state.activePage).toBe("integrations");
    expect(target.scrollIntoView).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "center",
    });
    expect(document.activeElement).toBe(target);
    expect(target.classList.contains(PULSE_CLASS)).toBe(true);
    target.blur();
    expect(target.classList.contains(PULSE_CLASS)).toBe(false);
  });

  it("shows a section from its top, without motion when the user asks for less", async () => {
    prefersReducedMotion = true;
    const context = setupSettingsViewLogic();
    await context.logic.initialize();
    const target = addTarget(context.content, "section");

    context.logic.openSearchResult(SEARCH_RESULT);

    expect(target.scrollIntoView).toHaveBeenCalledWith({
      behavior: "auto",
      block: "start",
    });
    expect(target.classList.contains(PULSE_CLASS)).toBe(false);
  });

  it("waits for a row that mounts later inside the page", async () => {
    const context = setupSettingsViewLogic();
    await context.logic.initialize();
    context.logic.openSearchResult(SEARCH_RESULT);

    const wrapper = document.createElement("div");
    context.content.append(wrapper);
    await settled();
    const target = addTarget(wrapper);
    await settled();
    expect(document.activeElement).toBe(target);

    target.blur();
    context.content.append(document.createElement("div"));
    await settled();
    expect(document.activeElement).not.toBe(target);
  });

  it.each(["page change", "cleanup"])(
    "stops the wait for a row at a %s",
    async (end) => {
      const context = setupSettingsViewLogic();
      await context.logic.initialize();
      context.logic.openSearchResult(SEARCH_RESULT);

      if (end === "cleanup") await context.logic.cleanup();
      else context.logic.setActivePage("general");
      const target = addTarget(context.content);
      await settled();

      expect(document.activeElement).not.toBe(target);
    },
  );

  it("clears the query with the overlay of the search", async () => {
    const context = setupSettingsViewLogic();
    await context.logic.initialize();

    context.logic.setSearchQuery("x");
    expect([...context.overlays.keys()]).toEqual(["settings-search"]);
    context.overlays.get("settings-search")?.();

    expect(context.setSearchQuery).toHaveBeenLastCalledWith("");
    expect(context.overlays.size).toBe(0);
  });

  it("opens the search with its shortcuts inside the dialog only", async () => {
    const context = setupSettingsViewLogic();
    await context.logic.initialize();
    const press = (target: Element, init: KeyboardEventInit) => {
      context.logic.setCompactSearchOpen(false);
      const event = new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        composed: true,
        ...init,
      });
      target.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(
        context.logic.state.isCompactSearchOpen,
      );
      return context.logic.state.isCompactSearchOpen;
    };
    const { outsideRoot, searchInput } = context;

    expect(press(outsideRoot, { key: "/" })).toBe(true);
    expect(press(outsideRoot, { key: "F", ctrlKey: true })).toBe(true);
    expect(press(searchInput, { key: "f", metaKey: true })).toBe(true);
    expect(press(searchInput, { key: "/" })).toBe(false);
    expect(press(outsideRoot, { key: "/", altKey: true })).toBe(false);
    expect(press(outsideRoot, { key: "f" })).toBe(false);
    expect(
      press(outsideRoot, { key: "f", ctrlKey: true, shiftKey: true }),
    ).toBe(false);
    expect(press(document.body, { key: "/" })).toBe(false);

    await context.logic.cleanup();
    expect(press(outsideRoot, { key: "/" })).toBe(false);
  });
});

describe("SettingsViewLogic X credentials", () => {
  it("fills the fields with the saved hints", async () => {
    const context = setupSettingsViewLogic({
      xDeveloperCredentialFieldHints: SAVED_HINTS,
    });
    await context.logic.initialize();

    expect(context.logic.state.xDeveloperCredentials).toEqual({
      ...SAVED_HINTS,
      bearerToken: "",
      clientId: "",
      clientSecret: "",
    });
  });

  it("saves only the changed fields, when every field has a value", async () => {
    const context = setupSettingsViewLogic({
      xDeveloperCredentialFieldHints: SAVED_HINTS,
    });
    await context.logic.initialize();

    context.logic.clearSavedXDeveloperCredentialHint(
      "apiKey",
      SAVED_HINTS.apiKey,
    );
    expect(context.logic.state.xDeveloperCredentials.apiKey).toBe("");
    context.logic.setXDeveloperCredential("apiKey", " new-key ");
    await context.logic.saveXDeveloperCredentialsOnBlur("apiKey");

    expect(context.settingsLogic.saveXDeveloperCredentials.mock.calls).toEqual([
      [{ apiKey: "new-key" }],
    ]);
  });

  it("restores the hint of an empty field without a save", async () => {
    const context = setupSettingsViewLogic({
      xDeveloperCredentialFieldHints: SAVED_HINTS,
    });
    await context.logic.initialize();

    context.logic.setXDeveloperCredential("apiKey", " ");
    await context.logic.saveXDeveloperCredentialsOnBlur("apiKey");

    expect(context.logic.state.xDeveloperCredentials.apiKey).toBe(
      SAVED_HINTS.apiKey,
    );
    expect(
      context.settingsLogic.saveXDeveloperCredentials,
    ).not.toHaveBeenCalled();
  });

  it("does not save a part of new credentials", async () => {
    const context = setupSettingsViewLogic();
    await context.logic.initialize();

    context.logic.setXDeveloperCredential("apiKey", "new-key");
    await context.logic.saveXDeveloperCredentialsOnBlur("apiKey");

    expect(
      context.settingsLogic.saveXDeveloperCredentials,
    ).not.toHaveBeenCalled();
  });

  it("needs saved credentials for followers", async () => {
    const without = setupSettingsViewLogic({
      xDeveloperCredentialFieldHints: { apiKey: "key***" },
    });
    const withKeys = setupSettingsViewLogic({
      xDeveloperCredentialFieldHints: SAVED_HINTS,
    });

    await without.logic.setXPeopleSaveTypeEnabled("x-follower" as never, true);
    await withKeys.logic.setXPeopleSaveTypeEnabled("x-follower" as never, true);

    expect(without.logic.state.isXFullSyncNoticeOpen).toBe(true);
    expect(
      without.settingsLogic.setXIntegrationSaveTypeEnabled,
    ).not.toHaveBeenCalled();
    expect(
      withKeys.settingsLogic.setXIntegrationSaveTypeEnabled,
    ).toHaveBeenCalledWith("x-follower", true);
  });
});

describe("SettingsViewLogic preferences", () => {
  it("saves the default for an empty date pattern", async () => {
    const context = setupSettingsViewLogic();
    await context.logic.initialize();

    context.logic.setShortDatePattern(" DD ");
    context.logic.setLongDatePattern(" ");
    await context.logic.saveDatePatterns();

    const saved = {
      shortDatePattern: "DD",
      longDatePattern: DEFAULT_SEARCH_RESULT_DATE_LONG_FORMAT,
    };
    expect(
      context.settingsLogic.setSearchResultDateFormat,
    ).toHaveBeenCalledWith(saved);
    expect(context.logic.state).toMatchObject(saved);
  });

  it("hides the scrollbars at once and shows them again after a failure", async () => {
    const context = setupSettingsViewLogic();
    await context.logic.initialize();

    const save = context.logic.setHideScrollbars(true);
    expect(document.documentElement.dataset.hideScrollbars).toBe("true");
    await save;
    expect(context.updateSettingConfig).toHaveBeenCalledWith(
      SETTINGS_CONFIG.hideScrollbars.id,
      { enabled: true },
    );

    context.updateSettingConfig.mockRejectedValueOnce(new Error("offline"));
    await context.logic.setHideScrollbars(false);
    expect(document.documentElement.dataset.hideScrollbars).toBe("true");
    expect(context.reported).toEqual(["save-hide-scrollbars"]);
  });
});

describe("SettingsViewLogic OpenRouter key", () => {
  it("shows the saved key until its removal reaches the connection", async () => {
    const context = setupSettingsViewLogic({ openRouterMaskedKey: "sk-...ab" });
    await context.logic.initialize();

    context.logic.removeAiProviderConnection({
      provider: "openrouter",
      id: "openrouter-key",
    });
    await settled();
    expect(
      context.settingsLogic.removeAIChatOpenRouterApiKey,
    ).toHaveBeenCalledOnce();
    expect(context.logic.state.openRouterApiKey).toBe("sk-...ab");

    context.logic.receiveInputs({
      ...context.inputs,
      openRouterMaskedKey: undefined,
    });
    expect(context.logic.state.openRouterApiKey).toBe("");
  });
});
