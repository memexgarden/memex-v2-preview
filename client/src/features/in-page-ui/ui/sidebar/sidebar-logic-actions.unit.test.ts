// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { AUTO_MODE_STORAGE_KEY } from "@/features/in-page-ui/storage/auto-mode";
import { getMemexUrl } from "@/utils/memex-url-utils";
import { createSidebar } from "./test-sidebar-logic";

vi.mock("@/features/settings/preload-ui", () => ({
  preloadSettingsUI: vi.fn(),
}));
vi.mock("./dashboard-surface", () => ({
  preloadSidebarDashboard: vi.fn(),
}));

describe("SidebarLogic user actions", () => {
  it("turns on auto mode and reloads the page", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    const reload = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({
      ...window.location,
      reload,
    } as Location);

    await sidebar.logic.enableAutoMode();

    vi.restoreAllMocks();
    expect(sidebar.localStorage.setItem).toHaveBeenCalledWith(
      AUTO_MODE_STORAGE_KEY,
      "true",
    );
    expect(reload).toHaveBeenCalledOnce();
    expect(sidebar.logic.state.enableAutoModeState).toBe("success");
  });

  it("opens the Dashboard in a new window when no extension tab API is available", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    const open = vi.spyOn(window, "open").mockReturnValue(null);

    await sidebar.logic.openDashboard();

    expect(open).toHaveBeenCalledWith(
      getMemexUrl("/dashboard"),
      "_blank",
      "noopener,noreferrer",
    );
    open.mockRestore();
    expect(sidebar.logic.state.openDashboardState).toBe("success");
  });

  it("hides the update card after the permission request, also when the extension reloaded", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    sidebar.bgModules.onboarding.requestAutoUpdatePermission.mockRejectedValue(
      new Error("Extension context invalidated."),
    );

    await sidebar.logic.grantAutoUpdatePermission();

    expect(
      sidebar.globalLogic.setPermissionRequestVisible,
    ).toHaveBeenCalledWith(false);
  });

  it("keeps the update card when the permission request fails", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    sidebar.bgModules.onboarding.requestAutoUpdatePermission.mockRejectedValue(
      new Error("Permission denied"),
    );

    await expect(sidebar.logic.grantAutoUpdatePermission()).rejects.toThrow(
      "Permission denied",
    );
    expect(
      sidebar.globalLogic.setPermissionRequestVisible,
    ).not.toHaveBeenCalled();
  });

  it("saves the display mode on this device", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();

    await sidebar.events.emit({
      type: "dashboardSidebarDisplayModeToggleRequested",
    });

    expect(sidebar.logic.state.displayMode).toBe("sidepanel");
    expect(
      sidebar.settingsPlugin.updateSidebarModeLocalConfig,
    ).toHaveBeenCalledWith({ mode: "sideBySide" });
  });

  it("reports a display mode that could not be saved and tells the user", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    const error = new Error("QuotaExceededError");
    sidebar.settingsPlugin.updateSidebarModeLocalConfig.mockRejectedValue(
      error,
    );

    await sidebar.logic.setDisplayMode("sideBySide");

    expect(sidebar.logic.state.displayMode).toBe("sidepanel");
    expect(sidebar.errorEvents.emitDetached).toHaveBeenCalledWith({
      type: "captureError",
      error,
      options: { context: "sidebar-set-display-mode", errorClass: "red" },
    });
    expect(sidebar.eventsOfType("showError")).toEqual([
      {
        type: "showError",
        errorCategory: "red",
        message: "Could not save sidebar display mode.",
      },
    ]);
  });

  it("keeps the display mode of a host that lays out the sidebar out of the settings", async () => {
    const sidebar = createSidebar({ onHostLayoutUpdate: vi.fn() });
    await sidebar.logic.initialize();

    await sidebar.logic.setDisplayMode("sideBySide");

    expect(sidebar.logic.state.displayMode).toBe("sidepanel");
    expect(
      sidebar.settingsPlugin.updateSidebarModeLocalConfig,
    ).not.toHaveBeenCalled();
  });

  it("follows the display mode in the settings", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    const [onSettingsChange] = sidebar.settingsPlugin.subscribe.mock
      .calls[0] as unknown as [() => void];

    sidebar.settings.inpageUi.find(
      (item) => item.id === "sidebarMode",
    )!.localConfig = { mode: "sideBySide" };
    onSettingsChange();

    expect(sidebar.logic.state.displayMode).toBe("sidepanel");
  });

  it("opens the tag picker for the Dashboard page tag request", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    const targetElement = document.createElement("button");

    await sidebar.events.emit({
      type: "dashboardPageTagRequested",
      targetElement,
    });

    expect(sidebar.logic.state.isTagPickerOpen).toBe(true);
    expect(sidebar.logic.state.tagPickerTargetElement).toBe(targetElement);
  });

  it("ends the editing in the sidebar when it closes", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const shadowRoot = host.attachShadow({ mode: "open" });
    const input = document.createElement("input");
    shadowRoot.appendChild(input);
    const sidebar = createSidebar({ shadowRoot });
    const editor = { onBlur: vi.fn() };
    sidebar.globalLogic.getActiveEditor.mockReturnValue(editor);
    await sidebar.logic.initialize();
    await sidebar.logic.setMode("sidebar");
    input.focus();
    const blur = vi.spyOn(input, "blur");

    await sidebar.logic.setMode("default");

    expect(editor.onBlur).toHaveBeenCalledOnce();
    expect(blur).toHaveBeenCalled();
    host.remove();
  });

  it("shows the ribbon instead of the default mode on a phone", async () => {
    const sidebar = createSidebar();
    sidebar.globalState.isMobile = true;
    await sidebar.logic.initialize();
    await sidebar.logic.setMode("sidebar");

    await sidebar.logic.setMode("default");

    expect(sidebar.logic.state.mode).toBe("ribbon");
  });

  it("stops forcing the sidebar open when it closes", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    await sidebar.events.emit({
      type: "sidebarOpen",
      route: "notes",
      forceOpen: true,
    });
    expect(sidebar.logic.state.setForceOpen).toBe(true);

    await sidebar.logic.setMode("default");

    expect(sidebar.logic.state.setForceOpen).toBe(false);
  });

  it("keeps the tag picker closed when the sidebar disconnects before it opens", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();

    const opening = sidebar.logic.openTagPicker();
    sidebar.logic.disconnect();
    await opening;

    expect(sidebar.logic.state.isTagPickerOpen).toBe(false);
  });

  it("keeps the tag picker closed when it closes before it opens", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();

    const opening = sidebar.logic.openTagPicker();
    sidebar.logic.closeTagPicker({ keepRibbonOpen: true });
    await opening;

    expect(sidebar.logic.state.isTagPickerOpen).toBe(false);
    expect(sidebar.logic.state.mode).toBe("ribbon");
    sidebar.logic.closeTagPicker();
    expect(sidebar.logic.state.mode).toBe("default");
  });

  it("closes the sidebar on the Dashboard close request", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    await sidebar.logic.setMode("sidebar");

    await sidebar.events.emit({ type: "dashboardSidebarCloseRequested" });

    expect(sidebar.logic.state.mode).toBe("default");
    expect(sidebar.eventsOfType("sidebarClose")).toEqual([
      { type: "sidebarClose" },
    ]);
  });

  it("hides the mobile action sidebar on the Dashboard close request", async () => {
    const onMobileActionSidebarHiddenChange = vi.fn();
    const sidebar = createSidebar({
      hideMobileActionSidebarOnClose: true,
      onMobileActionSidebarHiddenChange,
      renderMode: "mobile-browser",
    });
    await sidebar.logic.initialize();
    await sidebar.logic.setMode("sidebar");

    await sidebar.events.emit({ type: "dashboardSidebarCloseRequested" });

    expect(sidebar.logic.state.mode).toBe("hidden");
    expect(onMobileActionSidebarHiddenChange).toHaveBeenLastCalledWith(true);
  });

  it("closes the mobile sidebar to show a highlight", async () => {
    const sidebar = createSidebar({ renderMode: "mobile-browser" });
    await sidebar.logic.initialize();
    await sidebar.logic.setMode("sidebar");

    await sidebar.events.emit({
      type: "scrollToHighlight",
      contentId: "8e45a922-97cb-558b-9bf4-c576aaaca523",
    });

    expect(sidebar.logic.state.mode).toBe("default");
  });

  it("keeps the desktop sidebar open to show a highlight", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    await sidebar.logic.setMode("sidebar");

    await sidebar.events.emit({
      type: "scrollToHighlight",
      contentId: "8e45a922-97cb-558b-9bf4-c576aaaca523",
    });

    expect(sidebar.logic.state.mode).toBe("sidebar");
  });
});

// Seeded image: server/database/seed/landing-demo-diverse-library.sql.
const IMAGE_URL = "https://i.ytimg.com/vi/JErXHCGXOxU/maxresdefault.jpg";

describe("SidebarLogic dragged images", () => {
  function dragImage() {
    const image = document.createElement("img");
    image.src = IMAGE_URL;
    document.body.appendChild(image);
    image.dispatchEvent(new DragEvent("dragstart", { bubbles: true }));
    image.remove();
  }

  it("keeps the dragged page image until the drag ends", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();

    dragImage();
    expect(sidebar.logic.state.draggedImageUrl).toBe(IMAGE_URL);
    sidebar.logic.setDraggedImageDropZoneOver(true);
    expect(sidebar.logic.state.isDraggedImageOverDropZone).toBe(true);

    document.dispatchEvent(new DragEvent("dragend"));
    expect(sidebar.logic.state.draggedImageUrl).toBeUndefined();
    expect(sidebar.logic.state.isDraggedImageOverDropZone).toBe(false);
  });

  it("forgets the dragged image when a drag without an image starts", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    dragImage();

    document.body.dispatchEvent(new DragEvent("dragstart", { bubbles: true }));

    expect(sidebar.logic.state.draggedImageUrl).toBeUndefined();
  });

  it("stops following drags when the sidebar disconnects", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    dragImage();
    sidebar.logic.disconnect();

    document.dispatchEvent(new DragEvent("dragend"));
    document.body.dispatchEvent(new DragEvent("dragstart", { bubbles: true }));

    expect(sidebar.logic.state.draggedImageUrl).toBe(IMAGE_URL);
  });

  it("saves the dropped image, or the fallback image", async () => {
    const sidebar = createSidebar();
    const saveImage = vi.fn(async () => undefined);
    sidebar.globalLogic.remoteInterface = { contextMenu: { saveImage } };
    await sidebar.logic.initialize();
    dragImage();

    await sidebar.logic.saveDraggedImage();
    expect(saveImage).toHaveBeenLastCalledWith({ imageUrl: IMAGE_URL });
    expect(sidebar.logic.state.draggedImageUrl).toBeUndefined();

    await sidebar.logic.saveDraggedImage(IMAGE_URL);
    expect(saveImage).toHaveBeenCalledTimes(2);
    await sidebar.logic.saveDraggedImage();
    expect(saveImage).toHaveBeenCalledTimes(2);
    expect(sidebar.logic.state.saveDraggedImageState).toBe("success");
  });

  it("fails the image save where the UI cannot save images", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();

    await expect(sidebar.logic.saveDraggedImage(IMAGE_URL)).rejects.toThrow(
      "Image save is not available in this UI runtime",
    );
    expect(sidebar.logic.state.saveDraggedImageState).toBe("error");
  });
});
