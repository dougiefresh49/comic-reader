"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type React from "react";

const MIN_SWIPE_DISTANCE = 50;
const MIN_SCALE = 1;
const MAX_SCALE = 3.5;

function distanceBetween(
  a: { x: number; y: number },
  b: { x: number; y: number },
) {
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
}

function clampScale(v: number) {
  return Math.min(Math.max(v, MIN_SCALE), MAX_SCALE);
}

function clampOffset(v: number) {
  return Math.min(Math.max(v, -520), 520);
}

interface UsePinchZoomOptions {
  onSwipeLeft?: () => void;
  onSwipeRight?: () => void;
  /** When true, pinch/swipe handlers are inert (e.g. panel view handles gestures). */
  disabled?: boolean;
}

export function usePinchZoom({
  onSwipeLeft,
  onSwipeRight,
  disabled = false,
}: UsePinchZoomOptions = {}) {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });

  const scaleRef = useRef(1);
  const pointerMapRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ distance: number; scale: number } | null>(null);
  const swipeStartRef = useRef<number | null>(null);
  const onSwipeLeftRef = useRef(onSwipeLeft);
  const onSwipeRightRef = useRef(onSwipeRight);

  useEffect(() => {
    scaleRef.current = scale;
  }, [scale]);

  useEffect(() => {
    onSwipeLeftRef.current = onSwipeLeft;
  }, [onSwipeLeft]);

  useEffect(() => {
    onSwipeRightRef.current = onSwipeRight;
  }, [onSwipeRight]);

  const resetView = useCallback(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  // Panel view swaps these handlers out and back (#734, #737), so a gesture
  // that spans the swap must not leave pointer or swipe state behind.
  useEffect(() => {
    pointerMapRef.current.clear();
    pinchRef.current = null;
    swipeStartRef.current = null;
    if (disabled) {
      setScale(1);
      setOffset({ x: 0, y: 0 });
    }
  }, [disabled]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (disabled) return;
      const pointers = pointerMapRef.current;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);

      if (pointers.size === 1 && scaleRef.current === 1) {
        swipeStartRef.current = e.clientX;
      }

      if (pointers.size === 2) {
        const [first, second] = Array.from(pointers.values()) as [
          { x: number; y: number },
          { x: number; y: number },
        ];
        pinchRef.current = {
          distance: distanceBetween(first, second),
          scale: scaleRef.current,
        };
      }
    },
    [disabled],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (disabled) return;
      const pointers = pointerMapRef.current;
      const prev = pointers.get(e.pointerId);
      // Only track pointers this hook saw go down; a hovering mouse or pen
      // must not count toward a pinch or pass onPointerUp's check.
      if (!prev) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointers.size === 2 && pinchRef.current) {
        const [first, second] = Array.from(pointers.values()) as [
          { x: number; y: number },
          { x: number; y: number },
        ];
        const ratio =
          distanceBetween(first, second) / (pinchRef.current.distance || 1);
        const nextScale = clampScale(pinchRef.current.scale * ratio);
        setScale(nextScale);
        return;
      }

      if (pointers.size === 1 && scaleRef.current > 1 && prev) {
        setOffset((cur) => ({
          x: clampOffset(cur.x + e.clientX - prev.x),
          y: clampOffset(cur.y + e.clientY - prev.y),
        }));
      }
    },
    [disabled],
  );

  const endPointer = useCallback(
    (e: React.PointerEvent) => {
      if (disabled) return;
      const pointers = pointerMapRef.current;
      if (!pointers.has(e.pointerId)) {
        swipeStartRef.current = null;
        return;
      }
      const wasPinch = pointers.size === 2;
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinchRef.current = null;

      if (
        e.type === "pointerup" &&
        !wasPinch &&
        scaleRef.current === 1 &&
        swipeStartRef.current !== null
      ) {
        const delta = e.clientX - swipeStartRef.current;
        if (delta > MIN_SWIPE_DISTANCE) onSwipeRightRef.current?.();
        if (delta < -MIN_SWIPE_DISTANCE) onSwipeLeftRef.current?.();
      }
      swipeStartRef.current = null;
    },
    [disabled],
  );

  return {
    scale,
    offset,
    resetView,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: endPointer,
      onPointerCancel: endPointer,
    },
  };
}
