import type { LinkedInPageDeps } from "./linkedin-post-urls";
import { getMenuItemLabelElement } from "./linkedin-menu-items";

const ADD_TAGS_PILL_CLASS = "memex-linkedin-add-tags-pill";

function styleMenuItemLabelRow(
  labelContainer: HTMLElement,
  label: HTMLElement,
): void {
  Object.assign(labelContainer.style, {
    alignItems: "center",
    columnGap: "8px",
    display: "flex",
    flexDirection: "row",
    flexWrap: "nowrap",
    minWidth: "0",
  });
  Object.assign(label.style, {
    flex: "0 1 auto",
    minWidth: "0",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  });
}

function styleAddTagsPill(pill: HTMLElement): void {
  Object.assign(pill.style, {
    alignItems: "center",
    boxSizing: "border-box",
    cursor: "pointer",
    display: "inline-flex",
    height: "22px",
    marginLeft: "0",
    padding: "2px 8px",
    position: "relative",
    whiteSpace: "nowrap",
    zIndex: "1",
  });
}

function isAddTagsPillElement(value: EventTarget): value is HTMLElement {
  const classList = (value as HTMLElement).classList;
  return (
    typeof classList?.contains === "function" &&
    classList.contains(ADD_TAGS_PILL_CLASS)
  );
}

export function getAddTagsPillFromEvent(event: Event): HTMLElement | null {
  for (const pathItem of event.composedPath()) {
    if (isAddTagsPillElement(pathItem)) {
      return pathItem;
    }
  }

  return null;
}

export function stopLinkedInMenuEvent(event: Event): void {
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();
}

const ADD_TAGS_EVENT_NAMES = [
  "pointerdown",
  "pointerup",
  "mousedown",
  "mouseup",
  "touchstart",
  "touchend",
] as const;

export function setMenuItemAddTagsPill(
  deps: LinkedInPageDeps,
  menuItem: HTMLElement,
  postUrl: string,
  onPress: (pill: HTMLElement) => void,
): void {
  const label = getMenuItemLabelElement(menuItem);
  const labelContainer = label?.parentElement;
  if (!labelContainer) {
    return;
  }

  styleMenuItemLabelRow(labelContainer, label);
  const existingPill = labelContainer.querySelector<HTMLElement>(
    `.${ADD_TAGS_PILL_CLASS}`,
  );
  if (existingPill) {
    existingPill.dataset.linkedinPostUrl = postUrl;
    return;
  }

  const pill = deps.document.createElement("span");
  pill.className = ADD_TAGS_PILL_CLASS;
  pill.textContent = "Add tags";
  pill.dataset.linkedinPostUrl = postUrl;
  pill.setAttribute("role", "button");
  pill.setAttribute("tabindex", "0");
  pill.setAttribute("aria-label", "Add tags to saved Memex post");
  styleAddTagsPill(pill);
  for (const eventName of ADD_TAGS_EVENT_NAMES) {
    pill.addEventListener(eventName, (event) => stopLinkedInMenuEvent(event), {
      capture: true,
    });
  }
  pill.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }

      stopLinkedInMenuEvent(event);
      onPress(pill);
    },
    { capture: true },
  );

  label.insertAdjacentElement("afterend", pill);
}
