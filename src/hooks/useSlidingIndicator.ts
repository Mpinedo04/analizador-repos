import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';

export interface SlidingIndicatorResult<T extends HTMLElement = HTMLElement> {
  containerRef: React.RefObject<T>;
  indicatorStyle: CSSProperties;
  ready: boolean;
}

/**
 * Measures the active child button matching `[data-slide-key="<activeKey>"]` inside `containerRef`
 * and returns GPU-composited `transform: translateX(...)` + `width` styles so navigation underlines
 * and segmented pills glide smoothly with spring inertia instead of jumping abruptly.
 */
export function useSlidingIndicator<T extends HTMLElement = HTMLElement>(
  activeKey: string | number | null,
  deps: readonly unknown[] = [],
  options: { trackVertical?: boolean } = {}
): SlidingIndicatorResult<T> {
  const { trackVertical = false } = options;
  const containerRef = useRef<T>(null);
  const [geom, setGeom] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
    ready: boolean;
  }>({
    left: 0,
    top: 0,
    width: 0,
    height: 0,
    ready: false,
  });

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || activeKey === null) return;

    const measure = () => {
      const escaped = String(activeKey).replace(/"/g, '\\"');
      const target = container.querySelector<HTMLElement>(`[data-slide-key="${escaped}"]`);
      if (!target) {
        setGeom((prev) => (prev.ready ? { ...prev, ready: false } : prev));
        return;
      }
      const cRect = container.getBoundingClientRect();
      const tRect = target.getBoundingClientRect();
      if (tRect.width <= 0 || cRect.width <= 0) return;
      const left = tRect.left - cRect.left + container.scrollLeft;
      const top = tRect.top - cRect.top + container.scrollTop;
      const width = tRect.width;
      const height = tRect.height;
      setGeom((prev) =>
        prev.ready &&
        Math.abs(prev.left - left) < 0.5 &&
        Math.abs(prev.top - top) < 0.5 &&
        Math.abs(prev.width - width) < 0.5 &&
        Math.abs(prev.height - height) < 0.5
          ? prev
          : { left, top, width, height, ready: true }
      );
    };

    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(container);
    window.addEventListener('resize', measure, { passive: true });
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, trackVertical, ...deps]);

  return {
    containerRef,
    ready: geom.ready,
    indicatorStyle: trackVertical
      ? {
          width: `${geom.width}px`,
          height: `${geom.height}px`,
          top: 0,
          bottom: 'auto',
          transform: `translate3d(${geom.left}px, ${geom.top}px, 0)`,
          opacity: geom.ready ? 1 : 0,
        }
      : {
          width: `${geom.width}px`,
          transform: `translate3d(${geom.left}px, 0, 0)`,
          opacity: geom.ready ? 1 : 0,
        },
  };
}

/**
 * Updates CSS custom properties `--mx` and `--my` directly on `.rp-glow-card` elements
 * without triggering React re-renders or layout shifts.
 */
export function handleGlowPointerMove(e: ReactPointerEvent<HTMLElement>): void {
  const el = e.currentTarget;
  const rect = el.getBoundingClientRect();
  el.style.setProperty('--mx', `${(e.clientX - rect.left).toFixed(1)}px`);
  el.style.setProperty('--my', `${(e.clientY - rect.top).toFixed(1)}px`);
}
