import {
  getRedditPermalinkFromUrl,
  isRedditPost,
} from "@app/common/features/reddit/utils/reddit-extraction";

export const REDDIT_BUTTON_CONTAINER_CLASS = "memex-reddit-button-container";
const BUTTON_CONTAINER_SELECTOR = `.${REDDIT_BUTTON_CONTAINER_CLASS}`;
const ACTION_ROW_SELECTOR = '[data-testid="action-row"], [slot="actionRow"]';
const INFO_ROW_SELECTOR =
  '[data-testid="seeker-post-info-row"], [data-test-id="seeker-post-info-row"]';

const ROW_OR_CONTAINER_SELECTOR = `${ACTION_ROW_SELECTOR}, ${INFO_ROW_SELECTOR}, ${BUTTON_CONTAINER_SELECTOR}`;

/** The attributes that make an element a row, or give a post its address. */
export const REDDIT_ROW_AND_POST_ATTRIBUTES = [
  "slot",
  "data-testid",
  "data-test-id",
  "permalink",
  "content-href",
];

export function isInfoRow(element: Element): boolean {
  return element.matches(INFO_ROW_SELECTOR);
}

/** Whether an attribute change on this element can make a button possible. */
export function isRowOrPost(element: Element): boolean {
  return (
    element.localName === "shreddit-post" ||
    element.matches(ACTION_ROW_SELECTOR) ||
    isInfoRow(element)
  );
}

export function isButtonContainer(node: Node): boolean {
  return (
    node instanceof Element &&
    node.classList.contains(REDDIT_BUTTON_CONTAINER_CLASS)
  );
}

export function findButtonContainer(
  root: Element | ShadowRoot,
): HTMLElement | null {
  return root.querySelector<HTMLElement>(BUTTON_CONTAINER_SELECTOR);
}

export function findInfoRow(postEl: Element): Element | null {
  return postEl.querySelector(INFO_ROW_SELECTOR);
}

/**
 * Finds the rows in the given elements and in all shadow roots below them, and
 * visits each element once, also when one start element contains another. Rows
 * come per tree, outer trees first, with info rows before action rows: the
 * first row of a post gets the button.
 */
export function findRedditRows(
  startElements: Iterable<Element>,
  onShadowRoot: (root: ShadowRoot) => void,
): Element[] {
  const visited = new Set<Element>();
  const rows: Element[] = [];
  const trees: Element[][] = [[...startElements]];
  for (const topElements of trees) {
    const infoRows: Element[] = [];
    const actionRows: Element[] = [];
    const stack = topElements.toReversed();
    for (let el = stack.pop(); el; el = stack.pop()) {
      if (visited.has(el)) continue;
      visited.add(el);
      // One selector for each element: a full scan reads thousands of them.
      if (el.matches(ROW_OR_CONTAINER_SELECTOR)) {
        if (isButtonContainer(el)) continue;
        (isInfoRow(el) ? infoRows : actionRows).push(el);
      }
      if (el.shadowRoot) {
        onShadowRoot(el.shadowRoot);
        trees.push([...el.shadowRoot.children]);
      }
      for (
        let child = el.lastElementChild;
        child;
        child = child.previousElementSibling
      ) {
        stack.push(child);
      }
    }
    rows.push(...infoRows, ...actionRows);
  }
  return rows;
}

export function findClosestElementInComposedTree(
  start: Element,
  tagName: string,
): Element | null {
  let current: Node | null = start;
  while (current) {
    if (current instanceof Element && current.localName === tagName) {
      return current;
    }
    current =
      current.parentNode ??
      (current instanceof ShadowRoot ? current.host : null);
  }
  return null;
}

export function resolvePostPermalink(postEl: Element | null): string | null {
  const permalink =
    postEl?.getAttribute("permalink") ?? postEl?.getAttribute("content-href");
  if (permalink) return permalink;
  return isRedditPost(window.location.href)
    ? getRedditPermalinkFromUrl(window.location.href)
    : null;
}

/** Post addresses differ in form: relative or absolute, with or without title. */
export function isSameRedditPost(first: string, second: string): boolean {
  if (first === second) return true;
  const firstPost = getRedditPermalinkFromUrl(first);
  return firstPost !== "" && firstPost === getRedditPermalinkFromUrl(second);
}
