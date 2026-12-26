import { attachUiStylesToShadowRoot } from "@/features/ui-theme/utils/shadow-root-styles";
import { keepHostAttached } from "../utils/keep-host-attached";
import type { Mount } from "./shadow-dom-container";

export { mountComponent, type Mount } from "./shadow-dom-container";

/** A mount with its own host element in the page. */
export interface PageMount extends Mount {
  /** Takes the host element out of the page for good. */
  remove: () => void;
}

// Reviewed: RX-09
const DEFAULT_HOST_ELEMENT_CSS =
  "position: fixed; top: 10px; right: 10px; z-index: 2147483000; opacity: 1 !important;";

const isChromeExtensionPage = (loc: Location = window.location) =>
  loc.protocol === "chrome-extension:" ||
  loc.href.startsWith("chrome-extension://");

const shouldSkipContentScriptMount = () => {
  if (!isChromeExtensionPage()) {
    return false;
  }
  return true;
};

export const createMount = (params: {
  hostElementId: string;
  hostElementCss?: string;
  containerElementId: string;
  containerElementCss?: string;
}): PageMount => {
  if (shouldSkipContentScriptMount()) {
    throw new Error("Memex mount prevented on chrome-extension pages");
  }

  const existingHost = document.getElementById(params.hostElementId);
  if (existingHost) {
    existingHost.remove();
  }

  const host = document.createElement("div");
  host.id = params.hostElementId;
  host.style.cssText = params.hostElementCss ?? DEFAULT_HOST_ELEMENT_CSS;

  const container = document.createElement("div");
  container.id = params.containerElementId;
  container.style.opacity = "1";
  if (params.containerElementCss) {
    container.style.cssText = params.containerElementCss;
  }

  const shadow = host.attachShadow({ mode: "open" });
  attachUiStylesToShadowRoot(shadow);
  shadow.appendChild(container);
  document.documentElement.appendChild(host);

  const stopKeepingAttached = keepHostAttached(host);

  return {
    host,
    shadow,
    container,
    remove: () => {
      stopKeepingAttached();
      host.remove();
    },
  };
};
