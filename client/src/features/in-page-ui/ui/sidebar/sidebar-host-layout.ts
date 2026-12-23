import type {
  SidebarLogicDependencies,
  SidebarLogicState,
} from "./logic-state";
import { SIDEBAR_MIN_WIDTH } from "../../utils/sidebar-constants";

/**
 * Lays out the page for the sidebar: a host that lays out the sidebar gets
 * the layout, an extension page gets the sidebar width and the side-by-side
 * class on its root element. Obsidian keeps its own layout.
 */
export function updateSidebarHostLayout({
  inputs,
  state,
  displayMode,
  width,
}: {
  inputs: Pick<
    SidebarLogicDependencies,
    "hostEnvironment" | "onHostLayoutUpdate"
  >;
  state: Pick<SidebarLogicState, "mode" | "width">;
  displayMode: "overlay" | "sidepanel";
  width?: number;
}) {
  if (
    inputs.hostEnvironment === "obsidian" ||
    inputs.hostEnvironment === "obsidian-embed"
  ) {
    return;
  }

  if (inputs.onHostLayoutUpdate) {
    inputs.onHostLayoutUpdate({
      displayMode,
      width,
      sidebarMode: state.mode,
    });
    return;
  }

  const isSideBySide = displayMode === "sidepanel";
  const html = document.documentElement;

  if (state.mode === "sidebar") {
    const existingWidth = Number.parseFloat(
      html.style.getPropertyValue("--memex-sidebar-width"),
    );
    const totalWidth =
      width ??
      state.width ??
      (Number.isFinite(existingWidth) ? existingWidth : SIDEBAR_MIN_WIDTH);
    html.style.setProperty("--memex-sidebar-width", `${totalWidth}px`);
  } else {
    html.style.removeProperty("--memex-sidebar-width");
  }

  if (isSideBySide && state.mode === "sidebar") {
    html.classList.add("memex-side-by-side");
  } else {
    html.classList.remove("memex-side-by-side");
  }
}
