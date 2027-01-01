"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Bubble } from "~/types";

/**
 * How long read-aloud waits between two bubbles of one panel. The clips'
 * own silence and the next clip's load time add to it (#999).
 */
export const BUBBLE_GAP_MS = 100;
/** The same wait in page view when the next bubble is in another panel. */
const PANEL_CHANGE_GAP_MS = 400;

export function useAutoPlay(
  visibleBubbles: Bubble[],
  panels: { bubbleIds: string[] }[],
  autoPlayEnabled: boolean,
  play: (bubble: Bubble) => void,
  onPageEnd?: () => void,
) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // True while a gap timer is scheduled, so a "being read" control does not
  // flash to play between bubbles.
  const [pending, setPending] = useState(false);
  const enabledRef = useRef(autoPlayEnabled);
  const playRef = useRef(play);
  const onPageEndRef = useRef(onPageEnd);

  useEffect(() => {
    enabledRef.current = autoPlayEnabled;
  }, [autoPlayEnabled]);

  useEffect(() => {
    playRef.current = play;
  }, [play]);

  useEffect(() => {
    onPageEndRef.current = onPageEnd;
  }, [onPageEnd]);

  const cancelPending = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setPending(false);
  }, []);

  const scheduleNext = useCallback(
    (endedBubble: Bubble) => {
      if (!enabledRef.current) return;
      const idx = visibleBubbles.findIndex((b) => b.id === endedBubble.id);
      const next = visibleBubbles[idx + 1];
      setPending(true);
      if (next) {
        const samePanel = panels.some(
          (p) =>
            p.bubbleIds.includes(endedBubble.id) &&
            p.bubbleIds.includes(next.id),
        );
        timerRef.current = setTimeout(
          () => {
            setPending(false);
            playRef.current(next);
          },
          samePanel ? BUBBLE_GAP_MS : PANEL_CHANGE_GAP_MS,
        );
      } else {
        timerRef.current = setTimeout(() => {
          setPending(false);
          onPageEndRef.current?.();
        }, 800);
      }
    },
    [visibleBubbles, panels],
  );

  useEffect(() => () => cancelPending(), [cancelPending]);

  return { scheduleNext, cancelPending, pending };
}
