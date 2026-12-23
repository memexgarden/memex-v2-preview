import checkSvgMarkup from "@/files/icons/check.svg?raw";
import memexLogoSolidSvgMarkup from "@/files/icons/memexlogosolid.svg?raw";
import openSvgMarkup from "@/files/icons/open.svg?raw";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { LinkedInPageDeps } from "./linkedin-post-urls";
import { getMenuItemLabelElement } from "./linkedin-menu-items";

const LINKEDIN_MENU_ITEM_ICON_SIZE = "24";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

export function setMenuItemIcon(
  deps: MenuIconDeps,
  menuItem: HTMLElement,
  icon: "memex" | "check" = "memex",
): void {
  const copiedIconHost = getCopiedIconHost(menuItem);
  if (!copiedIconHost) {
    return;
  }

  const copiedIcon = ensureSvgIconHost(deps, copiedIconHost);
  copiedIcon.setAttribute("aria-hidden", "true");
  if (icon === "check") {
    replaceCopiedSvgWithCheckIcon(deps, copiedIcon);
    return;
  }

  replaceCopiedSvgWithMemexLogo(deps, copiedIcon);
}

export function setOpenPostMenuItemIcon(
  deps: MenuIconDeps,
  menuItem: HTMLElement,
): void {
  const copiedIconHost = getCopiedIconHost(menuItem);
  if (!copiedIconHost) {
    return;
  }

  const copiedIcon = ensureSvgIconHost(deps, copiedIconHost);
  copiedIcon.setAttribute("aria-hidden", "true");
  replaceCopiedSvgWithOpenIcon(deps, copiedIcon);
}

function getCopiedIconHost(menuItem: HTMLElement): Element | null {
  const copiedSvg = menuItem.querySelector<SVGSVGElement>("svg");
  if (copiedSvg) {
    return copiedSvg;
  }

  const label = getMenuItemLabelElement(menuItem);
  const labelContainer = label?.parentElement;
  if (labelContainer?.previousElementSibling) {
    return labelContainer.previousElementSibling;
  }

  return menuItem.querySelector(
    '[aria-hidden="true"], [data-supported-dps], [data-token-id]',
  );
}

function ensureSvgIconHost(
  deps: LinkedInPageDeps,
  iconHost: Element,
): SVGSVGElement {
  if (iconHost instanceof SVGSVGElement) {
    stabilizeMenuItemIconHost(iconHost);
    return iconHost;
  }

  const svg = deps.document.createElementNS(
    SVG_NAMESPACE,
    "svg",
  ) as SVGSVGElement;

  Array.from(iconHost.attributes).forEach((attribute) => {
    if (attribute.name === "id") {
      return;
    }

    svg.setAttribute(attribute.name, attribute.value);
  });
  if (!svg.getAttribute("width")) {
    svg.setAttribute("width", "16");
  }
  if (!svg.getAttribute("height")) {
    svg.setAttribute("height", "16");
  }
  stabilizeMenuItemIconHost(svg);

  iconHost.replaceWith(svg);
  return svg;
}

function stabilizeMenuItemIconHost(svg: SVGSVGElement): void {
  const width = LINKEDIN_MENU_ITEM_ICON_SIZE;
  const height = LINKEDIN_MENU_ITEM_ICON_SIZE;

  svg.setAttribute("width", width);
  svg.setAttribute("height", height);
  svg.setAttribute("data-supported-dps", `${width}x${height}`);
  svg.style.display = "block";
  svg.style.width = toCssLength(width);
  svg.style.height = toCssLength(height);
  svg.style.flex = `0 0 ${toCssLength(width)}`;
  svg.style.minWidth = toCssLength(width);
}

function toCssLength(value: string): string {
  return /^\d+(\.\d+)?$/.test(value) ? `${value}px` : value;
}

function replaceCopiedSvgWithMemexLogo(
  deps: MenuIconDeps,
  copiedIcon: SVGSVGElement,
): void {
  const logoSvg = getMemexLogoSvg(deps);
  if (!logoSvg) {
    return;
  }

  const viewBox = logoSvg.getAttribute("viewBox");
  if (viewBox) {
    copiedIcon.setAttribute("viewBox", viewBox);
  }

  copiedIcon.replaceChildren(
    ...Array.from(logoSvg.childNodes, (node) =>
      deps.document.importNode(node, true),
    ),
  );
  setSvgToCurrentColor(copiedIcon);
}

function getMemexLogoSvg(deps: MenuIconDeps): SVGSVGElement | undefined {
  const logoDocument = new DOMParser().parseFromString(
    memexLogoSolidSvgMarkup,
    "image/svg+xml",
  );
  if (logoDocument.querySelector("parsererror")) {
    deps.services.logger.error("Memex: Could not parse LinkedIn menu logo SVG");
    return undefined;
  }

  return logoDocument.querySelector<SVGSVGElement>("svg") ?? undefined;
}

function replaceCopiedSvgWithCheckIcon(
  deps: MenuIconDeps,
  copiedIcon: SVGSVGElement,
): void {
  const checkSvg = getCheckSvg(deps);
  if (!checkSvg) {
    return;
  }

  const viewBox = checkSvg.getAttribute("viewBox");
  if (viewBox) {
    copiedIcon.setAttribute("viewBox", viewBox);
  }

  copiedIcon.replaceChildren(
    ...Array.from(checkSvg.childNodes, (node) =>
      deps.document.importNode(node, true),
    ),
  );
  setSvgToCurrentColor(copiedIcon);
}

function getCheckSvg(deps: MenuIconDeps): SVGSVGElement | undefined {
  const checkDocument = new DOMParser().parseFromString(
    checkSvgMarkup,
    "image/svg+xml",
  );
  if (checkDocument.querySelector("parsererror")) {
    deps.services.logger.error("Memex: Could not parse LinkedIn check SVG");
    return undefined;
  }

  return checkDocument.querySelector<SVGSVGElement>("svg") ?? undefined;
}

function replaceCopiedSvgWithOpenIcon(
  deps: MenuIconDeps,
  copiedIcon: SVGSVGElement,
): void {
  const openSvg = getOpenPostSvg(deps);
  if (!openSvg) {
    return;
  }

  const viewBox = openSvg.getAttribute("viewBox");
  if (viewBox) {
    copiedIcon.setAttribute("viewBox", viewBox);
  }

  copiedIcon.replaceChildren(
    ...Array.from(openSvg.childNodes, (node) =>
      deps.document.importNode(node, true),
    ),
  );
  setSvgToCurrentColor(copiedIcon);
}

function getOpenPostSvg(deps: MenuIconDeps): SVGSVGElement | undefined {
  const openDocument = new DOMParser().parseFromString(
    openSvgMarkup,
    "image/svg+xml",
  );
  if (openDocument.querySelector("parsererror")) {
    deps.services.logger.error("Memex: Could not parse LinkedIn open post SVG");
    return undefined;
  }

  return openDocument.querySelector<SVGSVGElement>("svg") ?? undefined;
}

function setSvgToCurrentColor(svg: SVGSVGElement): void {
  svg.setAttribute("fill", "currentColor");
  svg.querySelectorAll<SVGElement>("[fill]").forEach((element) => {
    if (element.getAttribute("fill")?.toLowerCase() !== "none") {
      element.setAttribute("fill", "currentColor");
    }
  });
  svg.querySelectorAll<SVGElement>("[stroke]").forEach((element) => {
    if (element.getAttribute("stroke")?.toLowerCase() !== "none") {
      element.setAttribute("stroke", "currentColor");
    }
  });
}

export interface MenuIconDeps extends LinkedInPageDeps {
  services: { logger: Pick<LoggerServiceInterface, "error"> };
}
