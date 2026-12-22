import { vi } from "vitest";
import type { SettingsSearchItem } from "./search";
import {
  SettingsViewLogic,
  type SettingsViewLogicDependencies,
} from "./settings-view-logic";

export function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** A settings dialog with a scrollable page and a search input. */
function createDialog() {
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.innerHTML =
    "<div data-root><input data-search /><div data-content></div></div><button data-outside-root></button>";
  document.body.append(dialog);
  const get = <T extends HTMLElement>(selector: string) =>
    dialog.querySelector<T>(selector)!;
  const content = get<HTMLDivElement>("[data-content]");
  content.scrollTo = vi.fn() as never;
  return {
    dialog,
    root: get<HTMLDivElement>("[data-root]"),
    content,
    searchInput: get<HTMLInputElement>("[data-search]"),
    outsideRoot: get<HTMLButtonElement>("[data-outside-root]"),
  };
}

export function setupSettingsViewLogic(
  inputOverrides: Partial<SettingsViewLogicDependencies> = {},
) {
  const elements = createDialog();
  const settingsLogic = {
    setSearchResultDateFormat: vi.fn(async () => undefined),
    removeAIChatOpenRouterApiKey: vi.fn(async () => undefined),
    removeAiRuntimeConnection: vi.fn(async () => undefined),
    saveXDeveloperCredentials: vi.fn(async () => undefined),
    removeXDeveloperCredentials: vi.fn(async () => undefined),
    setXIntegrationSaveTypeEnabled: vi.fn(async () => undefined),
    setAIChatOpenRouterApiKey: vi.fn(async () => undefined),
  };
  const updateSettingConfig = vi.fn(async () => undefined);
  const overlays = new Map<string, () => void>();
  const setSearchQuery = vi.fn();
  const reported: string[] = [];
  const inputs = {
    settingsLogic,
    settingsPlugin: { updateSettingConfig },
    setSearchQuery,
    openSearchLink: vi.fn(),
    clearSearchLink: vi.fn(),
    searchLinkQuery: null,
    searchItems: null as SettingsSearchItem[] | null,
    overlayRegistry: {
      registerOverlay: ({ id, close }: { id: string; close: () => void }) => {
        overlays.set(id, close);
      },
      unregisterOverlay: (id: string) => {
        overlays.delete(id);
      },
    },
    ...inputOverrides,
  } as unknown as SettingsViewLogicDependencies;
  const logic = new SettingsViewLogic({
    bgModules: {
      errorHandling: {
        events: {
          emitDetached: (event: { options: { context: string } }) =>
            reported.push(event.options.context),
        },
      },
    } as never,
    initialInputs: inputs,
  });
  logic.rootRef.current = elements.root;
  logic.contentRef.current = elements.content;
  logic.searchInputRef.current = elements.searchInput;

  return {
    logic,
    inputs,
    settingsLogic,
    updateSettingConfig,
    overlays,
    setSearchQuery,
    reported,
    ...elements,
  };
}
