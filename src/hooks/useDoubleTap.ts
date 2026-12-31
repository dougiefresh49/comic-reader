"use client";

import { useCallback, useRef } from "react";
import type { HTMLAttributes } from "react";

const DOUBLE_TAP_MS = 320;
const DOUBLE_TAP_MAX_DIST = 28;

export function useDoubleTap(
  onDoubleTap: () => void,
  onSingleTap?: () => void,
) {
  const startRef = useRef<{ id: number; x: number; y: number } | null>(null);
  const lastTapRef = useRef<{ t: number; x: number; y: number } | null>(null);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  return useCallback(
    (): HTMLAttributes<HTMLElement> => ({
      // The panel swipe can capture the pointer on the outer container.
      // Count completed taps there so two drags cannot toggle views.
      onPointerDownCapture: (e) => {
        startRef.current = null;
        if (!e.isPrimary || e.button !== 0) return;
        if ((e.target as HTMLElement).closest("button, a")) return;
        startRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
      },
      onPointerCancelCapture: () => {
        startRef.current = null;
      },
      // Let the swipe handler finish before switching views on a double tap.
      onPointerUp: (e) => {
        const start = startRef.current;
        startRef.current = null;
        if (
          !start ||
          start.id !== e.pointerId ||
          Math.hypot(e.clientX - start.x, e.clientY - start.y) >
            DOUBLE_TAP_MAX_DIST
        )
          return;

        const now = Date.now();
        const prev = lastTapRef.current;
        lastTapRef.current = {
          t: now,
          x: e.clientX,
          y: e.clientY,
        };
        if (
          prev &&
          now - prev.t < DOUBLE_TAP_MS &&
          Math.hypot(e.clientX - prev.x, e.clientY - prev.y) <
            DOUBLE_TAP_MAX_DIST
        ) {
          lastTapRef.current = null;
          if (singleTapTimerRef.current) {
            clearTimeout(singleTapTimerRef.current);
            singleTapTimerRef.current = null;
          }
          onDoubleTap();
          return;
        }
        if (onSingleTap) {
          if (singleTapTimerRef.current) {
            clearTimeout(singleTapTimerRef.current);
          }
          singleTapTimerRef.current = setTimeout(() => {
            singleTapTimerRef.current = null;
            onSingleTap();
          }, DOUBLE_TAP_MS);
        }
      },
    }),
    [onDoubleTap, onSingleTap],
  );
}
