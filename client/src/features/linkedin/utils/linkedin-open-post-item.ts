import {
  setOpenPostMenuItemIcon,
  type MenuIconDeps,
} from "./linkedin-menu-icons";
import {
  OPEN_POST_MENU_ITEM_CLASS,
  setMenuItemHref,
  setMenuItemLabel,
} from "./linkedin-menu-items";

const OPEN_POST_LABEL = "Open Post in new Tab";

export function ensureOpenPostMenuItem(
  deps: MenuIconDeps,
  parent: Element,
  embedMenuItem: HTMLElement,
  postUrl: string,
  targetUrn: string,
): HTMLElement {
  const existingMenuItem = parent.querySelector<HTMLElement>(
    `.${OPEN_POST_MENU_ITEM_CLASS}`,
  );
  if (existingMenuItem) {
    updateOpenPostMenuItem(deps, existingMenuItem, postUrl, targetUrn);
    return existingMenuItem;
  }

  const openPostMenuItem = embedMenuItem.cloneNode(true) as HTMLElement;
  openPostMenuItem.classList.add(OPEN_POST_MENU_ITEM_CLASS);
  openPostMenuItem.removeAttribute("componentkey");
  openPostMenuItem
    .querySelectorAll("[componentkey]")
    .forEach((element) => element.removeAttribute("componentkey"));
  openPostMenuItem
    .querySelectorAll("#embed-small")
    .forEach((element) => element.removeAttribute("id"));
  updateOpenPostMenuItem(deps, openPostMenuItem, postUrl, targetUrn);
  openPostMenuItem.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    handleOpenPostMenuItemClick(deps, openPostMenuItem);
  });
  openPostMenuItem.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    handleOpenPostMenuItemClick(deps, openPostMenuItem);
  });

  return openPostMenuItem;
}

function updateOpenPostMenuItem(
  deps: MenuIconDeps,
  menuItem: HTMLElement,
  postUrl: string,
  targetUrn: string,
): void {
  setMenuItemHref(menuItem, postUrl);
  if (menuItem instanceof HTMLAnchorElement) {
    menuItem.target = "_blank";
    menuItem.rel = "noopener noreferrer";
  }
  menuItem.dataset.linkedinPostUrn = targetUrn;
  menuItem.dataset.linkedinPostUrl = postUrl;
  setOpenPostMenuItemIcon(deps, menuItem);
  setMenuItemLabel(menuItem, OPEN_POST_LABEL);
}

function handleOpenPostMenuItemClick(
  deps: MenuIconDeps,
  menuItem: HTMLElement,
): void {
  const postUrl = menuItem.dataset.linkedinPostUrl;
  if (!postUrl) {
    deps.services.logger.error(
      "Memex: Could not find LinkedIn post URL to open",
    );
    return;
  }

  const win = deps.document.defaultView;
  if (!win) {
    deps.services.logger.error("Memex: Could not open LinkedIn post");
    return;
  }

  win.open(postUrl, "_blank", "noopener,noreferrer");
}
