import { useEffect, useRef, type FC, type PropsWithChildren } from "react";

/**
 * Moves its content in an endless linear loop from `from` to `to`, for
 * marquees whose content is rendered twice. Skipped when the user prefers
 * reduced motion.
 */
export const LoopingTrack: FC<
  PropsWithChildren<{
    axis: "x" | "y";
    from: string;
    to: string;
    durationS: number;
    paused?: boolean;
    className?: string;
  }>
> = ({ axis, from, to, durationS, paused = false, className, children }) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const animationRef = useRef<Animation | null>(null);
  const animatedGeometryRef = useRef<string | null>(null);

  // Effect: cancels the Web Animations API loop on unmount.
  useEffect(() => {
    return () => {
      animationRef.current?.cancel();
      animationRef.current = null;
    };
  }, []);

  // Effect: Web Animations API loop on the track element, started on first active view, paused offscreen and replaced on a geometry change.
  useEffect(() => {
    const geometry = JSON.stringify([axis, from, to, durationS]);
    if (animatedGeometryRef.current !== geometry) {
      animatedGeometryRef.current = geometry;
      animationRef.current?.cancel();
      animationRef.current = null;
    }

    const track = trackRef.current;
    if (
      !track ||
      typeof track.animate !== "function" ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    if (paused) {
      animationRef.current?.pause();
      return;
    }

    if (animationRef.current) {
      animationRef.current.play();
      return;
    }

    const translate = axis === "x" ? "translateX" : "translateY";
    animationRef.current = track.animate(
      [
        { transform: `${translate}(${from})` },
        { transform: `${translate}(${to})` },
      ],
      {
        duration: durationS * 1000,
        easing: "linear",
        iterations: Infinity,
      },
    );
  }, [axis, from, to, durationS, paused]);

  return (
    <div
      ref={trackRef}
      className={className}
      style={{
        transform: `${axis === "x" ? "translateX" : "translateY"}(${from})`,
      }}
    >
      {children}
    </div>
  );
};
