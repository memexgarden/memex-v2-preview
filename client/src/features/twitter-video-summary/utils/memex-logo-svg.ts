export function forceSvgWhite(svg: SVGSVGElement): void {
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.style.display = "block";
  // The button sits on the video, so the logo stays white in every theme.
  svg.style.color = "white";

  for (const element of Array.from(svg.querySelectorAll("*"))) {
    if (element.hasAttribute("fill")) {
      element.setAttribute("fill", "currentColor");
    }
    if (element.hasAttribute("stroke")) {
      element.setAttribute("stroke", "currentColor");
    }
    element.removeAttribute("fill-opacity");
    element.removeAttribute("stroke-opacity");
  }
}
