import { describe, expect, it } from "vitest";
import { getVisibleSettingsNavGroups } from "./navigation";
import { getInPageBlocklistItems } from "./pages/in-page-blocklist-items";
import { getSettingsSearchItems, searchSettings } from "./search";
import { defaultSettings } from "./test-settings-logic";

function setup(isPhoneApp: boolean) {
  const settings = defaultSettings();
  const items = getSettingsSearchItems({
    settings,
    featureFlagLabels: [],
    isKindleImportEnabled: false,
    showBilling: true,
    showBetaFeatures: false,
    isPhoneApp,
  });
  const inPage = (id: string) =>
    settings.inpageUi.find((item) => item.id === id);
  return {
    pages: getVisibleSettingsNavGroups(items).flatMap((group) => group.pages),
    find: (query: string) => searchSettings(query, items).map(({ id }) => id),
    blocklists: getInPageBlocklistItems({
      settings,
      sidebarTriggerItem: inPage("sidebarTrigger"),
      highlightTooltipItem: inPage("highlightTooltip"),
      isPhoneApp,
    }).map(({ label }) => label),
  };
}

describe("settings in the phone app", () => {
  it("lists only pages and results that work on a phone", () => {
    const phone = setup(true);

    expect(phone.pages).not.toContain("shortcuts");
    expect(phone.find("keyboard shortcut")).toEqual([]);
    expect(phone.find("trigger position")).toEqual([]);
    // Highlighting a page in the app reads these two.
    expect(phone.pages).toContain("in-page");
    expect(phone.find("Highlight Tooltip")).toContain(
      "settings-inpage-highlightTooltip",
    );
    expect(phone.blocklists).toEqual(["Highlight Tooltip"]);
  });

  it("keeps every setting on the web and in the extension", () => {
    const web = setup(false);

    expect(web.pages).toEqual(expect.arrayContaining(["shortcuts", "in-page"]));
    expect(web.find("keyboard shortcut")).toContain("settings-shortcuts");
    expect(web.find("trigger position")).toEqual(["settings-sidebar"]);
    expect(web.blocklists).toEqual([
      "Sidebar",
      "Keyboard Shortcuts",
      "Highlight Tooltip",
    ]);
  });
});
