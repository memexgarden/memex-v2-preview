const ATTRIBUTE = "data-hide-scrollbars";

export function applyHideScrollbars(
  hidden: boolean,
  target: Element = document.documentElement,
): void {
  if (hidden) {
    target.setAttribute(ATTRIBUTE, "true");
  } else {
    target.removeAttribute(ATTRIBUTE);
  }
}

export function readAppliedHideScrollbars(target?: Element): boolean {
  return target?.getAttribute(ATTRIBUTE) === "true";
}

export function observeHideScrollbars(
  target: Element,
  onChange: (hidden: boolean) => void,
): () => void {
  const update = () => onChange(readAppliedHideScrollbars(target));
  const observer = new MutationObserver(update);
  observer.observe(target, { attributeFilter: [ATTRIBUTE] });
  update();
  return () => observer.disconnect();
}
