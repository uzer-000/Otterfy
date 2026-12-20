import type { TouchEvent as ReactTouchEvent } from 'react';
import { useRef, useState } from 'react';

/**
 * Computes damped elastic rubber-band resistance past a scroll/drag boundary.
 */
export function rubberBandDistance(offset: number, dimension = 240, constant = 0.55): number {
  const abs = Math.abs(offset);
  const damped = (abs * constant * dimension) / (dimension + constant * abs);
  return offset < 0 ? -damped : damped;
}

/**
 * Vertical touch rubber-banding for cards/sheets that smoothly snaps back with spring physics.
 */
export function useRubberBand(maxPull = 32) {
  const startYRef = useRef<number | null>(null);
  const [pullY, setPullY] = useState(0);
  const [dragging, setDragging] = useState(false);

  const onTouchStart = (e: ReactTouchEvent) => {
    startYRef.current = e.touches[0]?.clientY ?? null;
    setDragging(true);
  };

  const onTouchMove = (e: ReactTouchEvent) => {
    if (startYRef.current === null) return;
    const currentY = e.touches[0]?.clientY ?? startYRef.current;
    const delta = currentY - startYRef.current;
    const elastic = rubberBandDistance(delta, maxPull * 4, 0.35);
    setPullY(Math.max(-maxPull, Math.min(maxPull, elastic)));
  };

  const onTouchEnd = () => {
    startYRef.current = null;
    setDragging(false);
    setPullY(0);
  };

  return {
    pullY,
    dragging,
    rubberProps: {
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel: onTouchEnd,
    },
    rubberStyle: {
      transform: pullY !== 0 ? `translate3d(0, ${pullY.toFixed(1)}px, 0)` : undefined,
      transition: dragging ? 'none' : 'transform 380ms var(--ease-spring-snappy)',
    },
  };
}
