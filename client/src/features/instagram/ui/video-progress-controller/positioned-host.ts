/** The page elements that hold controllers, with their styles before. */
export type PositionedHosts = WeakMap<
  HTMLElement,
  { controllers: number; restore(): void }
>;

export function retainPositionedHost(
  positionedHosts: PositionedHosts,
  host: HTMLElement,
): () => void {
  let positioning = positionedHosts.get(host);
  if (!positioning) {
    const style = window.getComputedStyle(host);
    const overrides = [
      ...(style.position === "static" ? [["position", "relative"]] : []),
      ...(style.zIndex === "auto" ? [["z-index", "1"]] : []),
      ["isolation", "isolate"],
    ];
    const originalStyles = overrides.map(([property, value]) => ({
      property,
      value,
      originalValue: host.style.getPropertyValue(property),
      originalPriority: host.style.getPropertyPriority(property),
    }));
    for (const { property, value } of originalStyles) {
      host.style.setProperty(property, value);
    }
    positioning = {
      controllers: 0,
      restore() {
        for (const style of originalStyles) {
          if (
            host.style.getPropertyValue(style.property) === style.value &&
            host.style.getPropertyPriority(style.property) === ""
          ) {
            host.style.setProperty(
              style.property,
              style.originalValue,
              style.originalPriority,
            );
          }
        }
      },
    };
    positionedHosts.set(host, positioning);
  }
  const entry = positioning;
  entry.controllers += 1;
  return () => {
    entry.controllers -= 1;
    if (entry.controllers === 0) {
      entry.restore();
      positionedHosts.delete(host);
    }
  };
}
