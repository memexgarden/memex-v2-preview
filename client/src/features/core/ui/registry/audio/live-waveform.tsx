import { cn } from "../../coss/lib/utils.js";
import { useEffect, useEffectEvent, useRef } from "react";
import { useReducedMotion } from "../../vendor/audiocn/hooks/use-reduced-motion.js";
import { useVisibility } from "../../vendor/audiocn/hooks/use-visibility.js";
import { useFrameSource } from "../../vendor/audiocn/hooks/use-frame-source.js";
import {
  createFrameTask,
  createPainterClock,
} from "../../vendor/audiocn/lib/audio/frame-loop.js";
import { clamp } from "../../vendor/audiocn/lib/audio/decibels.js";
import type {
  FrameSource,
  VisualFrame,
} from "../../vendor/audiocn/lib/audio/types.js";

export interface LiveWaveformProps {
  label: string;
  className?: string;
  getLevel?: () => number;
  source?: FrameSource<VisualFrame>;
  paused?: boolean;
}

const SAMPLE_MS = 50;
const BAR_COUNT = 100;

export function LiveWaveform({
  label,
  className,
  getLevel,
  source,
  paused = false,
}: LiveWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const taskRef = useRef<ReturnType<typeof createFrameTask> | null>(null);
  const visible = useVisibility(canvasRef, () => taskRef.current?.wake());
  const reducedMotion = useReducedMotion();
  const sourceLevel = useRef(0);
  const seededSource = useRef<FrameSource<VisualFrame> | undefined>(undefined);
  const historyRef = useRef(Array<number>(BAR_COUNT).fill(0));
  useFrameSource(
    source,
    (frame) => {
      if (seededSource.current !== source) {
        seededSource.current = source;
        const count = Math.min(frame.historyLength, BAR_COUNT);
        historyRef.current.fill(0);
        for (let offset = 0; offset < count; offset += 1) {
          const historyIndex =
            (frame.historyStart + frame.historyLength - count + offset) %
            frame.history.length;
          historyRef.current[BAR_COUNT - count + offset] =
            frame.history[historyIndex] ?? 0;
        }
      }
      const index =
        (frame.historyStart + frame.historyLength - 1) % frame.history.length;
      sourceLevel.current =
        frame.historyLength > 0 ? (frame.history[index] ?? 0) : 0;
    },
    { enabled: !paused },
  );
  const readSample = useEffectEvent(() => ({
    paused,
    reducedMotion,
    level: paused ? 0 : (getLevel?.() ?? sourceLevel.current),
  }));

  // Effect: the frame task paints the canvas, and observers repaint it when
  // the theme or the size changes. Unmount stops all of them.
  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    const view = canvas?.ownerDocument.defaultView;
    if (!canvas || !context || !view) {
      return;
    }
    const clock = createPainterClock();
    const history = historyRef.current;
    const samples = { lastSample: 0, lastPaint: -Infinity, peak: 0 };
    let needsPaint = true;
    const task = createFrameTask((frameTime) => {
      const now = clock(frameTime);
      if (!visible.current && !needsPaint) {
        samples.lastSample = now;
        return false;
      }
      const sample = readSample();
      if (!sample.paused && visible.current) {
        const level = Number.isFinite(sample.level)
          ? clamp(sample.level, 0, 1)
          : 0;
        samples.peak = Math.max(samples.peak, level);
        while (now - samples.lastSample >= SAMPLE_MS) {
          history.shift();
          history.push(samples.peak);
          samples.peak = level;
          samples.lastSample += SAMPLE_MS;
        }
      } else {
        samples.lastSample = now;
      }
      if (
        sample.reducedMotion &&
        !sample.paused &&
        !needsPaint &&
        now - samples.lastPaint < 250
      ) {
        return true;
      }
      samples.lastPaint = now;
      needsPaint = false;
      const scale = view.devicePixelRatio || 1;
      const width = Math.round(canvas.clientWidth * scale);
      const height = Math.round(canvas.clientHeight * scale);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      context.clearRect(0, 0, width, height);
      context.fillStyle = view.getComputedStyle(canvas).color;
      const count = Math.min(BAR_COUNT, Math.floor(canvas.clientWidth / 4));
      if (count === 0) {
        return !sample.paused && visible.current;
      }
      const levels = history.slice(history.length - count);
      const step = width / count;
      const barWidth = step / 2;
      const shift =
        sample.paused || sample.reducedMotion
          ? 0
          : ((now - samples.lastSample) / SAMPLE_MS) * step;
      for (let index = 0; index < count; index += 1) {
        const position = index * step + barWidth / 2 - shift;
        if (position + barWidth < 0) {
          continue;
        }
        const level = levels[index] ?? 0;
        const barHeight =
          Math.max(0.04, Number.isFinite(level) ? clamp(level, 0, 1) : 0) *
          height;
        context.beginPath();
        context.roundRect(
          position,
          (height - barHeight) / 2,
          barWidth,
          barHeight,
          barWidth / 2,
        );
        context.fill();
      }
      return !sample.paused && visible.current;
    });
    const root = canvas.ownerDocument.documentElement;
    let dark = root.classList.contains("dark");
    const observer = new MutationObserver(() => {
      const nextDark = root.classList.contains("dark");
      if (dark !== nextDark) {
        dark = nextDark;
        needsPaint = true;
        task.wake();
      }
    });
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    const resizeObserver = new ResizeObserver(() => {
      needsPaint = true;
      task.wake();
    });
    resizeObserver.observe(canvas);
    taskRef.current = task;
    return () => {
      observer.disconnect();
      resizeObserver.disconnect();
      task.stop();
      taskRef.current = null;
    };
  }, [visible]);

  // Effect: wakes the frame task of the canvas when painting starts again.
  useEffect(() => {
    if (!paused || reducedMotion) {
      taskRef.current?.wake();
    }
  }, [paused, reducedMotion]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={label}
      data-paused={paused || undefined}
      className={cn(
        "block h-8 w-full min-w-0 text-primary data-paused:text-muted-foreground",
        className,
      )}
    />
  );
}
