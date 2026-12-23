import {
  getTargetUrnFromEmbedMenuItem,
  type LinkedInPageDeps,
} from "./linkedin-post-urls";

const EMBED_MENU_ITEM_SELECTOR =
  'a[role="menuitem"][href*="/preload/embed-modal/"][href*="targetUrn="]';
const PRIVATE_POST_REPORT_MENU_ITEM_SELECTOR =
  'a[role="menuitem"][href*="/preload/report-in-modal/"]';
const DETAIL_CONTROL_MENU_SELECTOR =
  '.feed-shared-control-menu__content.artdeco-dropdown__content--is-open[aria-hidden="false"][aria-label="Control Menu Options"]';

export function getDetailControlMenusFromNode(
  deps: LinkedInPageDeps,
  root: ParentNode | Node,
): Element[] {
  if (!(root instanceof Element) && root !== deps.document) {
    return [];
  }

  const menus = new Set<Element>();
  if (root instanceof Element && root.matches(DETAIL_CONTROL_MENU_SELECTOR)) {
    menus.add(root);
  }

  if (root instanceof Element) {
    const closestMenu = root.closest(DETAIL_CONTROL_MENU_SELECTOR);
    if (closestMenu) {
      menus.add(closestMenu);
    }
  }

  if ("querySelectorAll" in root) {
    for (const menu of root.querySelectorAll<Element>(
      DETAIL_CONTROL_MENU_SELECTOR,
    )) {
      menus.add(menu);
    }
  }

  return Array.from(menus);
}

export function getEmbedMenuItemsFromNode(
  deps: LinkedInPageDeps,
  root: ParentNode | Node,
): HTMLAnchorElement[] {
  if (!(root instanceof Element) && root !== deps.document) {
    return [];
  }

  const menuItems: HTMLAnchorElement[] = [];

  if (
    root instanceof HTMLAnchorElement &&
    getTargetUrnFromEmbedMenuItem(deps, root)
  ) {
    menuItems.push(root);
  }

  if ("querySelectorAll" in root) {
    menuItems.push(
      ...Array.from(
        root.querySelectorAll<HTMLAnchorElement>(EMBED_MENU_ITEM_SELECTOR),
      ).filter((menuItem) =>
        Boolean(getTargetUrnFromEmbedMenuItem(deps, menuItem)),
      ),
    );
  }

  return menuItems;
}

export function getPrivatePostReportMenuItemsFromNode(
  deps: LinkedInPageDeps,
  root: ParentNode | Node,
): HTMLAnchorElement[] {
  if (!(root instanceof Element) && root !== deps.document) {
    return [];
  }

  const menuItems: HTMLAnchorElement[] = [];

  if (
    root instanceof HTMLAnchorElement &&
    isPrivatePostReportMenuItem(deps, root)
  ) {
    menuItems.push(root);
  }

  if ("querySelectorAll" in root) {
    menuItems.push(
      ...Array.from(
        root.querySelectorAll<HTMLAnchorElement>(
          PRIVATE_POST_REPORT_MENU_ITEM_SELECTOR,
        ),
      ).filter((menuItem) => isPrivatePostReportMenuItem(deps, menuItem)),
    );
  }

  return menuItems;
}

function isPrivatePostReportMenuItem(
  deps: LinkedInPageDeps,
  menuItem: HTMLAnchorElement,
): boolean {
  if (menuItem.closest(DETAIL_CONTROL_MENU_SELECTOR)) {
    return false;
  }

  const parent = menuItem.parentElement;
  if (parent && getEmbedMenuItemsFromNode(deps, parent).length > 0) {
    return false;
  }

  const href = menuItem.getAttribute("href") ?? menuItem.href;
  try {
    const url = new URL(href, deps.document.location.origin);
    return url.searchParams.get("contentSource") === "GROUPS_POST";
  } catch {
    return false;
  }
}
