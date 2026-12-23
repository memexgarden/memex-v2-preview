import { setMenuItemIcon, type MenuIconDeps } from "./linkedin-menu-icons";
import {
  OPEN_POST_MENU_ITEM_CLASS,
  PRIVATE_POST_MENU_ITEM_CLASS,
  SAVE_POST_MENU_ITEM_CLASS,
  getNativeSaveMenuItem,
  isMenuItemPlacedAfter,
  placeInjectedMenuItems,
  removeInjectedMenuItems,
  setMenuItemLabel,
} from "./linkedin-menu-items";

const PRIVATE_POST_LABEL = "Private post - can't be saved to Memex";

export function injectPrivatePostMenuItem(
  deps: MenuIconDeps,
  reportMenuItem: HTMLAnchorElement,
): void {
  const parent = reportMenuItem.parentElement;
  if (!parent) {
    return;
  }

  const nativeSaveMenuItem = getNativeSaveMenuItem(parent);
  if (!nativeSaveMenuItem) {
    return;
  }

  removeInjectedMenuItems(parent, SAVE_POST_MENU_ITEM_CLASS);
  removeInjectedMenuItems(parent, OPEN_POST_MENU_ITEM_CLASS);

  const existingMenuItem = parent.querySelector<HTMLElement>(
    `.${PRIVATE_POST_MENU_ITEM_CLASS}`,
  );
  if (existingMenuItem) {
    if (isMenuItemPlacedAfter(nativeSaveMenuItem, existingMenuItem)) {
      return;
    }

    placeInjectedMenuItems(nativeSaveMenuItem, existingMenuItem, undefined);
    return;
  }

  const privatePostMenuItem = nativeSaveMenuItem.cloneNode(true) as HTMLElement;
  privatePostMenuItem.classList.add(PRIVATE_POST_MENU_ITEM_CLASS);
  privatePostMenuItem.removeAttribute("componentkey");
  privatePostMenuItem.removeAttribute("href");
  privatePostMenuItem.removeAttribute("target");
  privatePostMenuItem.removeAttribute("rel");
  privatePostMenuItem.setAttribute("aria-disabled", "true");
  privatePostMenuItem
    .querySelectorAll("[componentkey]")
    .forEach((element) => element.removeAttribute("componentkey"));
  privatePostMenuItem
    .querySelectorAll("#embed-small")
    .forEach((element) => element.removeAttribute("id"));
  setMenuItemIcon(deps, privatePostMenuItem);
  setMenuItemLabel(privatePostMenuItem, PRIVATE_POST_LABEL);
  privatePostMenuItem.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  privatePostMenuItem.addEventListener("keydown", (event) => {
    event.preventDefault();
    event.stopPropagation();
  });

  placeInjectedMenuItems(nativeSaveMenuItem, privatePostMenuItem, undefined);
}
