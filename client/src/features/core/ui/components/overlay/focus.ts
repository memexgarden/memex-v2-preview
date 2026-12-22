import {
  resolveOverlayPortalContainer,
  resolveOverlaySurface,
  type OverlayEnvironmentAnchor,
  type OverlayEnvironmentOptions,
} from "./environment";

/** The element that had focus before an overlay opened, and where it was. */
export interface OverlayFocusSession {
  opener: HTMLElement;
  root: Document | ShadowRoot;
  popup: HTMLElement | null;
  /** False when the opener belongs to the host page. */
  allowed: boolean;
  closing?: boolean;
}

function getActiveElement(root: Document | ShadowRoot): Element | null {
  let element = root.activeElement;
  while (element?.shadowRoot?.activeElement)
    element = element.shadowRoot.activeElement;
  return element;
}

export function containsFocus(container: Element, element: Element): boolean {
  if (container.contains(element)) return true;
  const root = element.getRootNode();
  return "host" in root && containsFocus(container, (root as ShadowRoot).host);
}

/**
 * Reads the focused element of the document of `element` as the opener of an
 * overlay. Null when nothing has focus, or when the popup has it already.
 */
export function readFocusSession({
  element,
  popup,
  triggerAnchor,
  options,
  environmentAnchor,
}: {
  element: OverlayEnvironmentAnchor;
  popup: HTMLElement | null;
  triggerAnchor: OverlayEnvironmentAnchor | null;
  options: OverlayEnvironmentOptions;
  environmentAnchor: OverlayEnvironmentAnchor | null;
}): OverlayFocusSession | null {
  const ownerDocument = element.ownerDocument;
  if (!ownerDocument) return null;
  const node = element.getRootNode();
  const root = "host" in node ? (node as ShadowRoot) : ownerDocument;
  const documentActiveElement = getActiveElement(ownerDocument);
  const opener =
    "host" in root && documentActiveElement === root.host
      ? getActiveElement(root)
      : documentActiveElement;
  if (
    !opener ||
    opener === ownerDocument.body ||
    opener === ownerDocument.documentElement ||
    !("focus" in opener) ||
    (popup && containsFocus(popup, opener))
  )
    return null;
  const surface = resolveOverlaySurface(
    resolveOverlayPortalContainer(options, environmentAnchor),
    options,
    environmentAnchor,
  );
  // The element the Memex React root renders into, when it is not a
  // shadow root: focus inside it is Memex UI, not the host page.
  const uiRegion =
    triggerAnchor?.nodeType === 1 ? (triggerAnchor as Element) : null;
  const owned =
    ("host" in root && opener.getRootNode() === root) ||
    (uiRegion != null &&
      uiRegion !== ownerDocument.body &&
      uiRegion !== ownerDocument.documentElement &&
      containsFocus(uiRegion, opener)) ||
    opener.closest(
      "[data-memex-button], [data-memex-overlay], [data-memex-popout], [data-memex-popout-portal-root], #memex-in-page-ui-host",
    ) != null;
  const event = ownerDocument.defaultView?.event;
  const keyboardOpened =
    event?.isTrusted &&
    (event.type === "keydown" ||
      event.type === "keyup" ||
      (event.type === "click" && "detail" in event && event.detail === 0));
  return {
    opener: opener as HTMLElement,
    root,
    popup,
    allowed: surface === "owned" || owned || Boolean(keyboardOpened),
  };
}

/** True unless the opener is gone or the user moved focus out of the popup. */
export function canRestoreFocus(session: OverlayFocusSession): boolean {
  if (!session.allowed || !session.popup || !session.opener.isConnected)
    return false;
  const ownerDocument = session.opener.ownerDocument;
  if (!ownerDocument.hasFocus()) return false;
  const activeElement = getActiveElement(ownerDocument);
  const active =
    "host" in session.root && activeElement === session.root.host
      ? (getActiveElement(session.root) ?? activeElement)
      : activeElement;
  return (
    !active ||
    active === ownerDocument.body ||
    active === ownerDocument.documentElement ||
    containsFocus(session.popup, active)
  );
}
