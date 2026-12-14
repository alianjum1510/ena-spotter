import { useEffect, useRef, useState } from "react";

const HOUR = 3_600_000;
const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Follows a target time. Small steps (playback frames, dragging the slider) are applied
 * directly; a jump of more than ~half an hour (clicking the track, replaying from 0) is eased
 * over a few hundred ms, so trucks glide and the heatmap morphs rather than teleporting.
 * A new target mid-glide continues from wherever the glide currently is.
 */
export function useSmoothTime(target: number): number {
  const [shown, setShown] = useState(target);
  const current = useRef(target);

  useEffect(() => {
    const from = current.current;
    const diff = target - from;
    if (Math.abs(diff) < 0.5 * HOUR || Math.abs(diff) > 72 * HOUR || reducedMotion()) {
      current.current = target;
      setShown(target);
      return;
    }
    const duration = Math.min(800, 280 + (Math.abs(diff) / HOUR) * 12);
    const t0 = performance.now();
    let id = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / duration);
      const eased = 1 - (1 - k) ** 3; // ease-out cubic
      current.current = from + diff * eased;
      setShown(current.current);
      if (k < 1) id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [target]);

  return shown;
}
