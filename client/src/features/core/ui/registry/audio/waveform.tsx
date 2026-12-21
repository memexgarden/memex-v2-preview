import { cn } from "../../coss/lib/utils.js";
import { useEffect, useLayoutEffect, useRef } from "react";
import { resampleLevels } from "../../vendor/audiocn/lib/audio/bands.js";
import { clamp } from "../../vendor/audiocn/lib/audio/decibels.js";

export interface WaveformProps {
  label: string;
  className?: string;
  bars: readonly number[];
  durationMs?: number;
  positionMs?: number;
  marks?: readonly number[];
}

const EMPTY_MARKS: readonly number[] = [];

export function Waveform({
  label,
  className,
  bars,
  durationMs = 0,
  positionMs = 0,
  marks = EMPTY_MARKS,
}: WaveformProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const barsRef = useRef<SVGGElement>(null);
  const paintRef = useRef<() => void>(() => {});
  // Effect: paints the bars into the SVG element before the browser shows it.
  useLayoutEffect(() => {
    const paint = () => {
      const svg = svgRef.current;
      const group = barsRef.current;
      if (!svg || !group) {
        return;
      }
      const levels = resampleLevels(
        bars,
        0,
        bars.length,
        new Float32Array(
          Math.min(bars.length, 100, Math.floor(svg.clientWidth / 4)),
        ),
      );
      svg.setAttribute("viewBox", `0 0 ${Math.max(levels.length * 4, 1)} 40`);
      const progress =
        durationMs > 0 ? clamp(positionMs / durationMs, 0, 1) : 0;
      const cuts = new Set(
        marks
          .filter((mark) => mark > 0 && mark < durationMs)
          .map((mark) => Math.floor((mark / durationMs) * levels.length)),
      );
      const rectangles = Array.from(levels, (level, index) => {
        const height = Math.max(
          2,
          (Number.isFinite(level) ? clamp(level, 0, 1) : 0) * 40,
        );
        const rect = svg.ownerDocument.createElementNS(
          svg.namespaceURI,
          "rect",
        );
        rect.setAttribute("x", String(index * 4 + 1));
        rect.setAttribute("y", String((40 - height) / 2));
        rect.setAttribute("width", "2");
        rect.setAttribute("height", String(height));
        rect.setAttribute("rx", "1");
        rect.setAttribute(
          "class",
          cuts.has(index)
            ? "fill-warning"
            : index < progress * levels.length
              ? "fill-primary"
              : "fill-muted-foreground",
        );
        return rect;
      });
      group.replaceChildren(...rectangles);
    };
    paintRef.current = paint;
    paint();
  }, [bars, durationMs, positionMs, marks]);

  // Effect: a resize observer paints the bars again when the SVG gets a new width.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) {
      return;
    }
    const observer = new ResizeObserver(() => paintRef.current());
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);
  return (
    <svg
      ref={svgRef}
      role="img"
      className={cn("block h-8 w-full min-w-0 fill-none", className)}
      viewBox="0 0 1 40"
      preserveAspectRatio="none"
      aria-label={label}
    >
      <title>{label}</title>
      {bars.length === 0 && (
        <path
          vectorEffect="non-scaling-stroke"
          d="M0 20H1"
          className="stroke-border stroke-1"
        />
      )}
      <g ref={barsRef} />
    </svg>
  );
}
