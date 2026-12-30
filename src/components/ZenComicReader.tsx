"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { Bubble, AudioTimestamps } from "~/types";
import type { PageDirectedPanel } from "~/types/panels";
import { highlightColorFor } from "~/lib/highlight-color";
import { sortPanelsForReading } from "~/lib/panel-reading-order";
import {
  pageLabel,
  spreadPagesFor,
  spreadPageTurns,
  type ReaderSpread,
} from "~/lib/spreads";
import { pageImageUrl } from "~/lib/storage";
import {
  prefetchTvPageImages,
  setTvDecodeAhead,
  tvPageImageInfo,
} from "~/lib/tv-page-image";
import { useSettings } from "~/hooks/useSettings";
import { hasAudio, useAudioPlayback } from "~/hooks/useAudioPlayback";
import { useAutoPlay } from "~/hooks/useAutoPlay";
import { usePinchZoom } from "~/hooks/usePinchZoom";
import { usePageNavigation } from "~/hooks/usePageNavigation";
import { usePanelNavigation } from "~/hooks/usePanelNavigation";
import { useDoubleTap } from "~/hooks/useDoubleTap";
import { useChromeAutoHide } from "~/hooks/useChromeAutoHide";
import { useWordHighlightSelector } from "~/hooks/useWordHighlight";
import { useTvMode } from "~/hooks/useTvMode";
import { useTvRemote } from "~/hooks/useTvRemote";
import { TopBar } from "./zen-comic-reader/TopBar";
import { ControlBar } from "./zen-comic-reader/ControlBar";
import { SpeechBox } from "./zen-comic-reader/SpeechBox";
import { PageSheet } from "./zen-comic-reader/PageSheet";
import { EdgePageNav } from "./zen-comic-reader/EdgePageNav";
import {
  OnboardingOverlay,
  useOnboarding,
} from "./zen-comic-reader/OnboardingOverlay";
import { SettingsSheet } from "./zen-comic-reader/SettingsSheet";
import {
  EndOfIssueScreen,
  type EndOfIssue,
} from "./zen-comic-reader/EndOfIssueScreen";
import {
  bubbleAccessibleName,
  bubbleSpeaker,
  buildSpeechContent,
} from "./zen-comic-reader/text-utils";
import { PanelViewFrame } from "./zen-comic-reader/PanelView";
import {
  collapseGroups,
  findGroupUnits,
  memberOwnText,
  memberSpeech,
  memberStartSeconds,
} from "./zen-comic-reader/balloon-group-playback";
import {
  styleToNormRect,
  unionPanelFocusBounds,
} from "./zen-comic-reader/PanelView.transforms";
import { LayeredPanel, PageArt } from "./zen-comic-reader/LayeredPanel";
import {
  BubbleWordHighlight,
  inBubbleMatch,
} from "./zen-comic-reader/BubbleWordHighlight";
import { PanelEffectsOverlay } from "./motion-comic/effects/PanelEffectsOverlay";
import { PanelAudioLayer } from "./motion-comic/PanelAudioLayer";
import { TvPanelAudioLayer } from "./motion-comic/TvPanelAudioLayer";
import {
  PanelViewHud,
  usePrefersReducedMotion,
} from "./zen-comic-reader/PanelView";

/** How long panel auto-play holds a panel with no voiced bubbles and no estimated duration before advancing. */
const SILENT_PANEL_DWELL_MS = 4000;

/**
 * The page a panel-view page turn is headed for while "Read to me" is on, or
 * null (#530). A page turn remounts the reader, so this carries read-aloud
 * across it. Module scope only: a reload or cold load starts silent.
 */
let readAloudCarryTo: string | null = null;

/**
 * The page a backward panel-view page turn is headed for, or null (#531). The
 * reader there opens panel view on its last panel instead of its first. Same
 * module-scope, one-shot shape as readAloudCarryTo.
 */
let lastPanelLandingTo: string | null = null;

interface ZenComicReaderProps {
  pageImage: string;
  bubbles: Bubble[];
  timestamps: Record<string, AudioTimestamps>;
  bookId: string;
  issueId: string;
  /** The book's display name (`books.name`), shown in the top bar (#831). */
  bookName: string;
  /** `issues.number`, shown in the top bar beside the book name. */
  issueNumber: number;
  prevPageLink?: string | null;
  nextPageLink?: string | null;
  /**
   * Set on the issue's last stop (#830): a forward turn there opens the
   * end-of-issue screen with these links.
   */
  endOfIssue?: EndOfIssue | null;
  pageNumber: number;
  pageCount: number;
  panels?: PageDirectedPanel[];
  /**
   * Set when this page is half of a spread (#724): both images, and the
   * plane `bubbles` and `panels` are already mapped onto.
   */
  spread?: ReaderSpread | null;
  /** Left pages of the issue's spreads, for the counter and the page sheet. */
  spreadStarts?: number[];
}

export default function ZenComicReader({
  pageImage,
  bubbles,
  timestamps,
  bookId,
  issueId,
  bookName,
  issueNumber,
  prevPageLink,
  nextPageLink,
  endOfIssue = null,
  pageNumber,
  pageCount,
  panels: rawPanels = [],
  spread = null,
  spreadStarts = [],
}: ZenComicReaderProps) {
  const panels = useMemo(() => sortPanelsForReading(rawPanels), [rawPanels]);
  const [selectedBubbleId, setSelectedBubbleId] = useState<string | null>(null);
  const [isPageSheetOpen, setIsPageSheetOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [panelViewMode, setPanelViewMode] = useState(false);
  const pathname = usePathname();
  // Pure read so StrictMode's double invoke sees the same value; the effect
  // below clears the carry at mount, so it is one-shot. It clears at unmount
  // too: the next page's reader has read the carry by then (it renders before
  // this one unmounts), and a turn abandoned mid-load must leave nothing set.
  const [panelAutoPlay, setPanelAutoPlay] = useState(
    () => readAloudCarryTo !== null && readAloudCarryTo === pathname,
  );
  const [landOnLastPanel] = useState(
    () => lastPanelLandingTo !== null && lastPanelLandingTo === pathname,
  );
  useEffect(() => {
    readAloudCarryTo = null;
    lastPanelLandingTo = null;
    return () => {
      readAloudCarryTo = null;
      lastPanelLandingTo = null;
    };
  }, []);
  // TV mode (#951): every TV-only attribute and listener below is gated on
  // this, so tablet, phone and desktop render and behave as before.
  const tvMode = useTvMode();
  const PanelAudio = tvMode ? TvPanelAudioLayer : PanelAudioLayer;
  const [pageNaturalSize, setPageNaturalSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    // A spread's plane size comes from its stored page sizes.
    if (spread) return;
    const probe = () => {
      const img = new window.Image();
      img.onload = () =>
        setPageNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
      img.src = pageImage;
      return img;
    };
    if (!tvMode) {
      const img = probe();
      // A hard load renders once before TV mode turns on (#962): the re-run
      // then stops this probe's full-size download.
      return () => {
        img.onload = null;
        img.src = "";
      };
    }
    // TV mode (#962): the size comes from the downscale, which reads the
    // original's, so the TV never loads the full image a second time. The
    // probe runs only when the downscale failed.
    let live = true;
    void tvPageImageInfo(pageImage).then(({ width, height }) => {
      if (!live) return;
      if (width > 0 && height > 0) setPageNaturalSize({ w: width, h: height });
      else probe();
    });
    return () => {
      live = false;
    };
  }, [pageImage, spread, tvMode]);
  const pageSize = spread ? spread.size : pageNaturalSize;
  // The counter's number: "8–9" on either half of a spread.
  const counterLabel = pageLabel(pageNumber, spreadStarts);
  const progressPage = spread ? spread.right.pageNumber : pageNumber;

  const systemReducedMotion = usePrefersReducedMotion();
  const focusBeforePanelRef = useRef<Element | null>(null);
  const panelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { isOnboardingOpen, dismissOnboarding } = useOnboarding();

  // The end-of-issue screen (#830). Only a page with `endOfIssue` can show it.
  const [endScreenRequested, setEndScreenRequested] = useState(false);
  const isEndScreenOpen = endScreenRequested && endOfIssue !== null;
  const focusBeforeEndScreenRef = useRef<Element | null>(null);
  // Forward turns go on when there is a next page or the end screen to open.
  const hasForwardTurn = !!nextPageLink || endOfIssue !== null;

  const anySheetOpen = isPageSheetOpen || isSettingsOpen;
  const { chromeVisible, showChrome, toggleChrome, lockChrome } =
    useChromeAutoHide();
  const router = useRouter();

  const {
    autoPlayEnabled,
    toggleAutoPlay,
    autoAdvancePage,
    toggleAutoAdvancePage,
    volumes,
    effectiveVolumes,
    setLayerVolume,
    toggleLayerMute,
    resetVolumes,
    muteAll,
    toggleMuteAll,
    voicesOnly,
    toggleVoicesOnly,
    playbackRate,
    setPlaybackRate,
    panelViewPreferred,
    setPanelViewPreferred,
    motionIntensity,
    setMotionIntensity,
    wordHighlightMode,
    setWordHighlightMode,
    captionBar,
    setCaptionBar,
  } = useSettings();

  // The TV runs camera motion and panel effects at a few frames a second,
  // so TV mode turns both off whatever Settings says (#962).
  const effectsOff =
    tvMode || systemReducedMotion || motionIntensity !== "full";
  const cameraOff = tvMode || systemReducedMotion || motionIntensity === "off";

  // TV mode (#962): queue the downscaled copies of the next and previous
  // pages behind this page's own, so a page turn shows art at once. Leaving
  // the page drops the ones not started yet.
  useEffect(() => {
    if (!tvMode) return;
    const imagesOf = (page: number) => {
      const halves = spreadPagesFor(page, spreadStarts);
      const pages = halves ? [halves.left, halves.right] : [page];
      return pages.map((n) => pageImageUrl(bookId, issueId, n));
    };
    const turns = spreadPageTurns(pageNumber, spreadStarts, pageCount);
    return prefetchTvPageImages(
      [turns.next, turns.prev]
        .filter((n): n is number => n !== null)
        .flatMap(imagesOf),
    );
  }, [tvMode, bookId, issueId, pageNumber, pageCount, spreadStarts]);

  // Neighbour copies are decoded ahead in TV page view only (#978).
  useEffect(() => {
    setTvDecodeAhead(tvMode && !panelViewMode);
  }, [tvMode, panelViewMode]);

  const clearPanelTimer = useCallback(() => {
    if (panelTimerRef.current !== null) {
      clearTimeout(panelTimerRef.current);
      panelTimerRef.current = null;
    }
  }, []);

  const visibleBubbles = useMemo(
    () =>
      bubbles.filter(
        (b) =>
          !b.ignored &&
          (b.type === "SPEECH" ||
            b.type === "NARRATION" ||
            b.type === "CAPTION") &&
          b.style,
      ),
    [bubbles],
  );

  // Joined balloons that play as one clip (#451), keyed by each member's id.
  const groupUnits = useMemo(
    () => findGroupUnits(visibleBubbles, timestamps),
    [visibleBubbles, timestamps],
  );

  // A bubble's caption and highlight words: its slice of a group clip, or
  // its own clip's words.
  const speechFor = useCallback(
    (b: Bubble) => {
      const unit = groupUnits.get(b.id);
      return unit
        ? memberSpeech(unit, b)
        : buildSpeechContent(timestamps[b.id], b.ocr_text);
    },
    [groupUnits, timestamps],
  );

  // Autoplay walks only bubbles with audio, a joined group once as its lead;
  // tapping and rendering keep the full visibleBubbles list.
  const voicedBubbles = useMemo(
    () => collapseGroups(visibleBubbles.filter(hasAudio), groupUnits),
    [visibleBubbles, groupUnits],
  );

  // Assigned after useAudioPlayback below; ref breaks the ordering cycle
  // (togglePanelAutoPlay feeds usePanelNavigation which feeds the audio hook).
  const stopAllRef = useRef<() => void>(() => undefined);
  const cancelPendingRef = useRef<() => void>(() => undefined);

  // Options objects, not flags: onClose and onClick pass a click event.
  const exitPanelView = useCallback(
    (opts?: { keepPlaying: true }) => {
      clearPanelTimer();
      // The playing clip must not run on into page view, or its end hands off
      // to page-view auto-play, which walks the page by itself (#594, #493).
      // The double tap is the exception: the kid asked for that bubble on the
      // full page, and page view's Auto-play setting decides what follows
      // (#708). A held clip stays held too, for the floating play (#728).
      if (!opts?.keepPlaying) stopAllRef.current();
      cancelPendingRef.current();
      // A turn may still be loading the next page; it must mount silent.
      readAloudCarryTo = null;
      lastPanelLandingTo = null;
      setPanelViewMode(false);
      setPanelAutoPlay(false);
      setPanelViewPreferred(false);
      const el = focusBeforePanelRef.current;
      focusBeforePanelRef.current = null;
      if (el instanceof HTMLElement) {
        queueMicrotask(() => el.focus());
      }
    },
    [clearPanelTimer, setPanelViewPreferred],
  );

  // The HUD toggle reads the audio hook's play state, so it is defined below
  // that hook; the keyboard reaches it through this ref.
  const togglePanelAutoPlayRef = useRef<() => void>(() => undefined);
  const onTogglePanelAutoPlayKey = useCallback(
    () => togglePanelAutoPlayRef.current(),
    [],
  );
  // Set when read-aloud turns on around a clip already sounding or held
  // (#728): the play effect below then skips one run instead of restarting
  // the panel at its first bubble.
  const keepCurrentClipRef = useRef(false);

  const navigateNextRef = useRef<(() => void) | null>(null);
  const navigatePrevRef = useRef<(() => void) | null>(null);

  const {
    panelIndex,
    setPanelIndex,
    goNext: goNextPanel,
    goPrev: goPrevPanel,
    gestureBind,
    panelContainerRef,
  } = usePanelNavigation({
    panelCount: panels.length,
    enabled: panelViewMode && panels.length > 0,
    keyboardEnabled: !anySheetOpen && !isOnboardingOpen && !isEndScreenOpen,
    onExit: exitPanelView,
    onTogglePanelAutoPlay: onTogglePanelAutoPlayKey,
    onPastEnd: () => navigateNextRef.current?.(),
    onBeforeStart: () => navigatePrevRef.current?.(),
  });

  const activePanel = panels[panelIndex] ?? null;

  useEffect(() => {
    if (!panelViewMode || !activePanel) return;
    setSelectedBubbleId((id) =>
      id && activePanel.bubbleIds.includes(id) ? id : null,
    );
  }, [panelViewMode, panelIndex, activePanel]);

  const orderedPanelBubbles = useMemo(() => {
    if (!activePanel) return [];
    const idSet = new Set(activePanel.bubbleIds);
    return visibleBubbles.filter((b) => idSet.has(b.id));
  }, [activePanel, visibleBubbles]);

  /**
   * Camera/dim target: panel bbox unioned with its bubble rects so speech
   * bubbles that overflow the panel stay lit and in frame. Bubble rects come
   * from the always-present render `style` percentages (`box_2d` is
   * pixel-space with optional fields). Consumed ONLY by PanelViewFrame's
   * camera and dim mask. LayeredPanel and PanelEffectsOverlay keep the
   * original `panel.boundingBox` for mask/effect positioning.
   */
  const focusBounds = useMemo(() => {
    if (!activePanel) return null;
    const rects = orderedPanelBubbles.flatMap((b) =>
      b.style ? [styleToNormRect(b.style)] : [],
    );
    return unionPanelFocusBounds(activePanel.boundingBox, rects);
  }, [activePanel, orderedPanelBubbles]);

  const displayBubbles = useMemo(() => {
    if (!panelViewMode || !panels.length || !activePanel) return visibleBubbles;
    const idSet = new Set(activePanel.bubbleIds);
    return visibleBubbles.filter((b) => idSet.has(b.id));
  }, [panelViewMode, panels.length, activePanel, visibleBubbles]);

  const enterPanelView = useCallback(
    (opts?: { carryToPanel: number }) => {
      if (!panels.length) return;
      // Page-view playback must not carry in, or the first tap lands on a
      // playing selected bubble and pauses it (#581). The double tap is the
      // exception: it lands on the playing bubble's panel and lets the clip
      // finish there, since the kid asked to see that bubble up close (#707),
      // or keeps a held clip held for the HUD's Read to resume (#728).
      if (opts?.carryToPanel === undefined) stopAllRef.current();
      cancelPendingRef.current();
      focusBeforePanelRef.current = document.activeElement;
      setPanelIndex(opts?.carryToPanel ?? 0);
      setPanelViewMode(true);
      setPanelViewPreferred(true);
    },
    [panels.length, setPanelIndex, setPanelViewPreferred],
  );

  const handleTogglePanelView = useCallback(() => {
    if (panelViewMode) exitPanelView();
    else enterPanelView();
  }, [panelViewMode, exitPanelView, enterPanelView]);

  // With nothing paused, the floating play opens panel view plus read-aloud
  // in one tick: the play effect below then reads panel 0's first voiced
  // bubble, the page's first in reading order.
  // showChrome: the top bar may have auto-hidden already, and panel view
  // should open with its Pause control on screen.
  const handleFloatingPlay = useCallback(() => {
    showChrome();
    enterPanelView();
    setPanelAutoPlay(true);
  }, [enterPanelView, showChrome]);

  useEffect(() => {
    if (panelViewPreferred && panels.length > 0 && !panelViewMode) {
      focusBeforePanelRef.current = document.activeElement;
      // Same tick as entering panel view: the play effect starts a bubble as
      // soon as panel view and read-aloud are both on (#531).
      setPanelIndex(landOnLastPanel ? panels.length - 1 : 0);
      setPanelViewMode(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // On the issue's last stop a forward turn opens the end-of-issue screen
  // instead (#830), and everything sounding stops, read-aloud's ambience too.
  const openEndScreen = useCallback(() => {
    clearPanelTimer();
    stopAllRef.current();
    cancelPendingRef.current();
    readAloudCarryTo = null;
    setPanelAutoPlay(false);
    focusBeforeEndScreenRef.current = document.activeElement;
    setEndScreenRequested(true);
  }, [clearPanelTimer]);
  // Back to the last page as it was: same page, same panel, same view.
  const closeEndScreen = useCallback(() => {
    setEndScreenRequested(false);
    const el = focusBeforeEndScreenRef.current;
    focusBeforeEndScreenRef.current = null;
    if (el instanceof HTMLElement) queueMicrotask(() => el.focus());
  }, []);

  const { navigatePrev: rawNavigatePrev, navigateNext: rawNavigateNext } =
    usePageNavigation({
      prevPageLink,
      nextPageLink,
      onPastLastPage: endOfIssue ? openEndScreen : undefined,
      // Panel mode has its own arrow-key handler; sheets, the onboarding
      // overlay and the end-of-issue screen own the keyboard while open.
      keyboardEnabled:
        !panelViewMode &&
        !anySheetOpen &&
        !isOnboardingOpen &&
        !isEndScreenOpen,
    });
  // Every page turn in this file goes through these, so an autoplay turn and a
  // manual one (HUD arrow, key, swipe) both carry read-aloud on (#530).
  // A backward turn in panel view lands on the previous page's last panel
  // (#531).
  const navigatePrev = useCallback(() => {
    readAloudCarryTo =
      panelViewMode && panelAutoPlay && prevPageLink ? prevPageLink : null;
    lastPanelLandingTo = panelViewMode && prevPageLink ? prevPageLink : null;
    rawNavigatePrev();
  }, [panelViewMode, panelAutoPlay, prevPageLink, rawNavigatePrev]);
  const navigateNext = useCallback(() => {
    readAloudCarryTo =
      panelViewMode && panelAutoPlay && nextPageLink ? nextPageLink : null;
    lastPanelLandingTo = null;
    rawNavigateNext();
  }, [panelViewMode, panelAutoPlay, nextPageLink, rawNavigateNext]);
  navigateNextRef.current = navigateNext;
  navigatePrevRef.current = navigatePrev;
  const {
    scale,
    offset,
    resetView,
    handlers: pinchHandlers,
  } = usePinchZoom({
    onSwipeLeft: navigateNext,
    onSwipeRight: navigatePrev,
    disabled: panelViewMode,
  });

  const scheduleNextRef = useRef<((b: Bubble) => void) | null>(null);
  const panelViewModeRef = useRef(panelViewMode);
  const panelAutoPlayRef = useRef(panelAutoPlay);
  const panelIndexRef = useRef(panelIndex);
  const orderedPanelVoicedBubbles = useMemo(
    () => collapseGroups(orderedPanelBubbles.filter(hasAudio), groupUnits),
    [orderedPanelBubbles, groupUnits],
  );
  const orderedPanelVoicedBubblesRef = useRef(orderedPanelVoicedBubbles);
  const panelsRef = useRef(panels);
  const playBubbleRef = useRef<(b: Bubble) => void | undefined>(undefined);
  const autoAdvancePanelRef = useRef(goNextPanel);

  useEffect(() => {
    // Stop the previous panel even when the new one has no clip to replace
    // it. Entering panel view by double tap keeps the page's playing clip.
    if (
      panelViewMode &&
      panelViewModeRef.current &&
      panelIndexRef.current !== panelIndex
    ) {
      stopAllRef.current();
    }
    panelViewModeRef.current = panelViewMode;
    panelIndexRef.current = panelIndex;
  }, [panelViewMode, panelIndex]);
  useEffect(() => {
    panelAutoPlayRef.current = panelAutoPlay;
  }, [panelAutoPlay]);
  useEffect(() => {
    orderedPanelVoicedBubblesRef.current = orderedPanelVoicedBubbles;
  }, [orderedPanelVoicedBubbles]);
  useEffect(() => {
    panelsRef.current = panels;
  }, [panels]);
  useEffect(() => {
    // Both dwell timers use the setting as of the turn, including changes
    // made while the clip was playing. Manual turns always use goNextPanel.
    autoAdvancePanelRef.current = () => {
      if (!autoAdvancePage && panelIndex === panels.length - 1) {
        setPanelAutoPlay(false);
        return;
      }
      goNextPanel();
    };
  }, [goNextPanel, autoAdvancePage, panelIndex, panels.length]);

  const handleBubbleEnded = useCallback(
    (b: Bubble) => {
      if (panelViewModeRef.current) {
        if (!panelAutoPlayRef.current) return;
        clearPanelTimer();
        const list = orderedPanelVoicedBubblesRef.current;
        const idx = list.findIndex((x) => x.id === b.id);
        if (idx >= 0 && idx < list.length - 1) {
          const nextBubble = list[idx + 1];
          if (nextBubble) {
            panelTimerRef.current = setTimeout(() => {
              const play = playBubbleRef.current;
              if (nextBubble && play) play(nextBubble);
            }, 400);
          }
          return;
        }
        const pi = panelIndexRef.current;
        const plist = panelsRef.current;
        const panel = plist[pi];
        const dwellMs =
          panel?.estimatedDurationSeconds != null
            ? Math.max(
                400,
                Math.min(8000, panel.estimatedDurationSeconds * 1000),
              )
            : 1200;
        panelTimerRef.current = setTimeout(() => {
          autoAdvancePanelRef.current();
        }, dwellMs);
        return;
      }
      scheduleNextRef.current?.(b);
    },
    [clearPanelTimer],
  );

  const {
    playBubble: rawPlayBubble,
    seekCurrent,
    stopAll,
    togglePlayPause,
    isPlaying,
    pausedBubbleId,
    wordHighlight,
  } = useAudioPlayback({
    bookId,
    issueId,
    timestamps,
    onBubbleEnded: handleBubbleEnded,
    volume: effectiveVolumes.dialogue,
    playbackRate,
  });
  stopAllRef.current = stopAll;

  // A joined group's member plays the lead's clip from the member's first
  // word, reusing the clip when it is already loaded (#451).
  const playBubble = useCallback(
    (b: Bubble) => {
      const unit = groupUnits.get(b.id);
      if (!unit) {
        setSelectedBubbleId(b.id);
        rawPlayBubble(b);
        return;
      }
      const startAt = memberStartSeconds(unit, b.id);
      setSelectedBubbleId(unit.spans ? b.id : unit.lead.id);
      if (seekCurrent(unit.lead.id, startAt)) return;
      rawPlayBubble(unit.lead, {
        startAt,
        words: unit.words,
        spans: unit.spans ?? undefined,
      });
    },
    [groupUnits, rawPlayBubble, seekCurrent],
  );

  // The balloon whose word is lit. In a joined group it walks member to
  // member, and the selection (outline, caption, in-bubble marker) follows.
  // Per member, never per word (#87).
  const speakingId = useWordHighlightSelector(wordHighlight, (s) => s.bubbleId);
  useEffect(() => {
    if (speakingId !== null && groupUnits.has(speakingId)) {
      setSelectedBubbleId(speakingId);
    }
  }, [speakingId, groupUnits]);

  useEffect(() => {
    playBubbleRef.current = playBubble;
  }, [playBubble]);

  // Turns panel read-aloud on around the clip already sounding or held, so
  // its end hands on through the panel instead of the panel starting over.
  const readAloudFromCurrentClip = useCallback(() => {
    keepCurrentClipRef.current = true;
    setPanelAutoPlay(true);
  }, []);

  // In panel view the HUD's Pause holds a playing clip and Read resumes a
  // held one, whoever started it, so the button means one thing (#728). A
  // held clip counts only on its own panel: leaving the panel drops the
  // selection (the effect above), and Read then starts that panel fresh.
  const togglePanelAutoPlay = useCallback(() => {
    if (isPlaying) {
      clearPanelTimer();
      togglePlayPause();
      // A turn may still be loading the next page; it must mount silent.
      readAloudCarryTo = null;
      setPanelAutoPlay(false);
      return;
    }
    if (panelAutoPlay) {
      // Read-aloud waits between bubbles: there is no clip to hold, so
      // cancel the pending advance and stop.
      clearPanelTimer();
      stopAll();
      readAloudCarryTo = null;
      setPanelAutoPlay(false);
      return;
    }
    if (pausedBubbleId !== null && selectedBubbleId !== null) {
      togglePlayPause();
      readAloudFromCurrentClip();
      return;
    }
    setPanelAutoPlay(true);
  }, [
    isPlaying,
    panelAutoPlay,
    pausedBubbleId,
    selectedBubbleId,
    clearPanelTimer,
    togglePlayPause,
    stopAll,
    readAloudFromCurrentClip,
  ]);
  togglePanelAutoPlayRef.current = togglePanelAutoPlay;

  // Only the double tap carries a playing or held bubble across the toggle;
  // with neither it toggles as every other control does (#707, #708, #728).
  const handleDoubleTap = useCallback(() => {
    if (!isPlaying && pausedBubbleId === null) return handleTogglePanelView();
    if (panelViewMode) return exitPanelView({ keepPlaying: true });
    // The highlight holds through a pause, so speakingId names the joined
    // group's member even while held.
    const carriedId = speakingId ?? selectedBubbleId ?? pausedBubbleId;
    const idx = panels.findIndex(
      (p) => carriedId !== null && p.bubbleIds.includes(carriedId),
    );
    if (idx < 0) return enterPanelView();
    enterPanelView({ carryToPanel: idx });
    // A playing clip hands on to panel read-aloud when page view's Auto-play
    // is on; a held one waits for Read.
    if (isPlaying && autoPlayEnabled) readAloudFromCurrentClip();
  }, [
    isPlaying,
    pausedBubbleId,
    panelViewMode,
    speakingId,
    selectedBubbleId,
    panels,
    autoPlayEnabled,
    handleTogglePanelView,
    exitPanelView,
    enterPanelView,
    readAloudFromCurrentClip,
  ]);

  const doubleTapBinder = useDoubleTap(handleDoubleTap, toggleChrome);
  const doubleTapProps = doubleTapBinder();

  const autoAdvancePageCb = useCallback(() => {
    if (autoAdvancePage) navigateNextRef.current?.();
  }, [autoAdvancePage]);

  const {
    scheduleNext,
    cancelPending,
    pending: autoPlayPending,
  } = useAutoPlay(
    voicedBubbles,
    autoPlayEnabled,
    playBubble,
    autoAdvancePageCb,
  );

  scheduleNextRef.current = scheduleNext;
  cancelPendingRef.current = cancelPending;

  useEffect(() => {
    if (!panelViewMode || !panelAutoPlay) return;
    clearPanelTimer();
    if (keepCurrentClipRef.current) {
      keepCurrentClipRef.current = false;
      return clearPanelTimer;
    }
    const panel = panels[panelIndex];
    if (!panel) return;
    const idSet = new Set(panel.bubbleIds);
    const list = voicedBubbles.filter((b) => idSet.has(b.id));
    if (!list.length) {
      const ms =
        panel.estimatedDurationSeconds != null
          ? Math.max(600, panel.estimatedDurationSeconds * 1000)
          : SILENT_PANEL_DWELL_MS;
      panelTimerRef.current = setTimeout(() => {
        autoAdvancePanelRef.current();
      }, ms);
      return () => clearPanelTimer();
    }
    const first = list[0];
    const play = playBubbleRef.current;
    if (first && play) play(first);
    return () => clearPanelTimer();
  }, [
    panelViewMode,
    panelAutoPlay,
    panelIndex,
    panels,
    voicedBubbles,
    clearPanelTimer,
  ]);

  const selectedBubble =
    displayBubbles.find((b) => b.id === selectedBubbleId) ?? null;

  const handleBubbleClick = useCallback(
    (bubble: Bubble) => {
      // A silent bubble has no ended event. Leave read-aloud and its timer
      // alone, including when the tap lands between clips.
      const voiced = hasAudio(groupUnits.get(bubble.id)?.lead ?? bubble);
      if (panelViewMode && panelAutoPlay && !voiced) return;
      cancelPending();
      clearPanelTimer();
      // A group member pauses or resumes only while its own words are the
      // ones lit (or its clip is still loading); otherwise the tap plays from
      // its first word, after the group ended or on another member's turn.
      const onIt =
        selectedBubbleId === bubble.id &&
        (!groupUnits.has(bubble.id) ||
          speakingId === bubble.id ||
          (isPlaying && speakingId === null));
      if (onIt) {
        togglePlayPause();
      } else {
        playBubble(bubble);
      }
      if (!panelViewMode) return;
      // In panel view a tap to pause is the HUD's Pause, so Read resumes the
      // held clip (#728). A tap that plays hands on to panel read-aloud when
      // page view's Auto-play is on, as the double tap does (#733). A bubble
      // with no clip never ends, so it has nothing to hand on from.
      if (onIt && isPlaying) {
        readAloudCarryTo = null;
        setPanelAutoPlay(false);
      } else if (autoPlayEnabled && !panelAutoPlay && voiced) {
        readAloudFromCurrentClip();
      }
    },
    [
      selectedBubbleId,
      groupUnits,
      speakingId,
      isPlaying,
      togglePlayPause,
      cancelPending,
      playBubble,
      clearPanelTimer,
      panelViewMode,
      autoPlayEnabled,
      panelAutoPlay,
      readAloudFromCurrentClip,
    ],
  );

  const speech = useMemo(
    () => (selectedBubble ? speechFor(selectedBubble) : null),
    [selectedBubble, speechFor],
  );

  // Per bubble, never per word: the reader holds whether the selected
  // bubble's words can light on the art; the word index stays in the
  // leaves (SpeechBox, BubbleWordHighlight) so a word change does not
  // re-render this component (#87).
  const wordMatch = useMemo(
    () =>
      speech ? inBubbleMatch(speech.words, selectedBubble?.textGeometry) : null,
    [speech, selectedBubble],
  );
  const showInBubble = wordMatch !== null && wordHighlightMode !== "caption";
  // The caption bar is a setting (#607). With it off, a bubble whose words
  // cannot light up on the art (no word boxes, or the "Caption" mode) still
  // shows the caption while it plays, and the card goes away when playback
  // ends. In the "In bubble" mode a bubble with no word boxes plays with no
  // caption at all (#934). One boolean, read everywhere the bar's content is
  // drawn.
  const captionShown =
    captionBar ||
    (isPlaying && !showInBubble && wordHighlightMode !== "bubble");
  const pageAspect = (() => {
    const image = selectedBubble?.textGeometry?.image;
    return image && image.w > 0 && image.h > 0 ? image.h / image.w : 1;
  })();

  const announceText = useMemo(() => {
    if (!panelViewMode || !panels.length || !activePanel) return "";
    const idx = panelIndex + 1;
    const total = panels.length;
    // Quote the bubble the reader is on, and name that bubble's speaker.
    // The quote is the caption box's text for that bubble (the corrected
    // text sent to ElevenLabs when it has audio), not its raw OCR text.
    const bubble =
      orderedPanelBubbles.find((b) => b.id === selectedBubble?.id) ??
      orderedPanelBubbles[0];
    const speaker = bubble ? bubbleSpeaker(bubble) : "";
    const snippet = bubble ? speechFor(bubble).cleanText : "";
    // Says what the caption box shows sighted readers for a silent bubble.
    const silent = bubble && !hasAudio(bubble) ? "No voice yet." : "";
    return [
      `Panel ${idx} of ${total}.`,
      speaker ? `${speaker} speaks: ${snippet}` : snippet,
      silent,
    ]
      .filter(Boolean)
      .join(" ");
  }, [
    panelViewMode,
    panels.length,
    panelIndex,
    activePanel,
    orderedPanelBubbles,
    selectedBubble,
    speechFor,
  ]);

  useEffect(() => {
    if (!panelViewMode || !panelContainerRef.current) return;
    panelContainerRef.current.focus();
  }, [panelViewMode, panelContainerRef, panelIndex]);

  // Back on the remote closes the topmost layer, or leaves for the library.
  const handleTvBack = useCallback(() => {
    if (isPageSheetOpen) setIsPageSheetOpen(false);
    else if (isSettingsOpen) setIsSettingsOpen(false);
    else if (isEndScreenOpen) closeEndScreen();
    else if (isOnboardingOpen) dismissOnboarding();
    else if (panelViewMode) {
      // Not back to the button that opened panel view: focus leaves for the
      // body, and useTvRemote lands it on a bubble (the one left from when
      // a clip or read-aloud was running, else the page's first), so the
      // next Back leaves the reader.
      focusBeforePanelRef.current = null;
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      exitPanelView();
    } else router.push("/");
  }, [
    isPageSheetOpen,
    isSettingsOpen,
    isEndScreenOpen,
    isOnboardingOpen,
    panelViewMode,
    closeEndScreen,
    dismissOnboarding,
    exitPanelView,
    router,
  ]);
  const gestureProps = gestureBind();

  // A clip plays, or auto-play waits out the gap before the next bubble or
  // the page turn: the floating button is a pause, so it does not flash to
  // play at every bubble boundary (#706).
  const pageBeingRead = isPlaying || autoPlayPending;

  // Narration is content: SpeechBox (or its empty-state card) sits below the
  // panel chrome row, above the progress bar. In panel mode the HUD play is
  // the ONLY play control, so SpeechBox gets no onTogglePlay there.
  const caption = speech ? (
    <SpeechBox
      bubbleId={selectedBubble?.id ?? ""}
      speaker={selectedBubble ? bubbleSpeaker(selectedBubble) : undefined}
      text={speech.cleanText}
      words={speech.words}
      wordHighlight={wordHighlight}
      // "In bubble" drops the caption pill only where the art lights up.
      showWordPill={!(wordMatch && wordHighlightMode === "bubble")}
      isPlaying={tvMode ? pageBeingRead : isPlaying}
      onTogglePlay={
        panelViewMode
          ? undefined
          : tvMode && pageBeingRead
            ? handleFloatingPause
            : togglePlayPause
      }
      voiced={selectedBubble ? hasAudio(selectedBubble) : true}
      tv={tvMode}
    />
  ) : (
    <div
      className="flex min-h-[78px] w-full items-center justify-center rounded-2xl border border-white/10 bg-black/70 p-3 text-sm text-neutral-400"
      data-tv-caption={tvMode ? "" : undefined}
    >
      Tap a bubble to hear it
    </div>
  );

  const inPanelView = panelViewMode && panels.length > 0;
  // The one affordance to start with the bar off, like a paused video's big
  // play button. It stays while the top bar hides.
  const showFloatingPlay =
    !panelViewMode &&
    !captionShown &&
    panels.length > 0 &&
    voicedBubbles.length > 0;

  // TV mode (#962): the bubble focus cue hides while bubbles are being read,
  // the gaps between them included (page auto-play's, or panel read-aloud's,
  // which a pause turns off), so the word highlight is the only cue. The
  // arrows then wake the controls instead of moving bubble focus (#991).
  const beingRead = pageBeingRead || (panelViewMode && panelAutoPlay);
  const tvCueHidden = tvMode && beingRead;
  // Pause holds the clip where it is, so play picks it up from that word
  // (#714). In auto-play's gap there is no clip to hold: cancelling the gap
  // leaves nothing paused, and play then starts the page over.
  function handleFloatingPause() {
    if (isPlaying) togglePlayPause();
    cancelPending();
  }
  // A paused clip resumes in page view; its `ended` hands on to auto-play as
  // usual. A page turn, a tap on another bubble or panel view clears it.
  const handleFloatingResumeOrPlay = () => {
    if (pausedBubbleId !== null) togglePlayPause();
    else handleFloatingPlay();
  };

  // Called after the panel-container focus effect above, so a panel turn
  // lands on the panel's first bubble. The remote's play/pause (Enter while
  // reading, the media keys) does what the bar's play/pause does (#991).
  const { barFocused: tvBarFocused } = useTvRemote({
    enabled: tvMode,
    navEnabled: !anySheetOpen && !isOnboardingOpen && !isEndScreenOpen,
    focusKey: panelViewMode ? `panel:${panelIndex}` : "page",
    onBack: handleTvBack,
    reading: beingRead,
    resumable: panelViewMode || pausedBubbleId !== null,
    onPlayPause: panelViewMode
      ? togglePanelAutoPlay
      : pageBeingRead
        ? handleFloatingPause
        : handleFloatingResumeOrPlay,
  });

  // A sheet holds the chrome up; in TV mode so does focus on a bar control.
  useEffect(() => {
    lockChrome(anySheetOpen || tvBarFocused);
  }, [anySheetOpen, tvBarFocused, lockChrome]);

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-black"
        inert={isOnboardingOpen || isEndScreenOpen}
        data-tv-reader={tvMode ? "" : undefined}
        data-tv-cue-hidden={tvCueHidden ? "" : undefined}
      >
        <TopBar
          // TV mode pins the top bar: the remote's route to Panel view and
          // Settings, and the page sits below it there.
          visible={tvMode || chromeVisible}
          bookName={bookName}
          issueNumber={issueNumber}
          onOpenPages={() => setIsPageSheetOpen(true)}
          onOpenSettings={() => setIsSettingsOpen(true)}
          panelViewMode={panelViewMode}
          hasPanels={panels.length > 0}
          onTogglePanelView={handleTogglePanelView}
          tv={tvMode}
        />

        <div
          className="relative flex flex-1 items-center justify-center overflow-hidden p-4"
          data-tv-stage={tvMode ? "" : undefined}
        >
          <div
            ref={panelContainerRef}
            tabIndex={panelViewMode ? 0 : -1}
            className="relative flex h-full w-full touch-none items-center justify-center outline-none"
            {...(panelViewMode ? gestureProps : pinchHandlers)}
            // A mouse drag on the page <img> starts the browser's image
            // drag-and-drop, which fires pointercancel and ends the swipe the
            // panel gesture reads (#514).
            onDragStart={panelViewMode ? (e) => e.preventDefault() : undefined}
          >
            <div
              {...doubleTapProps}
              data-tv-frame-box={tvMode ? "" : undefined}
              className="relative flex h-full w-full flex-col items-center justify-center"
              style={{
                transform: panelViewMode
                  ? undefined
                  : `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
                transition: panelViewMode
                  ? undefined
                  : "transform 120ms ease-out",
              }}
            >
              <PanelViewFrame
                panelViewMode={panelViewMode}
                panels={panels}
                panelIndex={panelIndex}
                reducedMotion={cameraOff}
                pageSize={pageSize}
                focusBounds={focusBounds}
                dimOutsideFocus
                cameraEffects={false}
                spreadAspect={
                  spread ? spread.size.w / spread.size.h : undefined
                }
                tv={tvMode}
              >
                {panelViewMode && activePanel?.foregroundPolygons ? (
                  <LayeredPanel
                    pageImage={pageImage}
                    spread={spread}
                    bbox={activePanel.boundingBox}
                    polygons={activePanel.foregroundPolygons}
                    effectsSlot={
                      <PanelEffectsOverlay
                        panel={activePanel}
                        active={panelViewMode}
                        reducedMotion={effectsOff}
                      />
                    }
                  />
                ) : (
                  <>
                    <PageArt
                      pageImage={pageImage}
                      spread={spread}
                      alt="Comic page"
                    />
                    <PanelEffectsOverlay
                      panel={activePanel}
                      active={panelViewMode}
                      reducedMotion={effectsOff}
                    />
                  </>
                )}
                {showInBubble && selectedBubble && speech ? (
                  <BubbleWordHighlight
                    key={selectedBubble.id}
                    wordHighlight={wordHighlight}
                    bubbleId={selectedBubble.id}
                    words={speech.words}
                    boxesByTimingIndex={wordMatch.boxesByTimingIndex}
                    aspect={pageAspect}
                    reducedMotion={cameraOff}
                    color={highlightColorFor(selectedBubble.fillColor)}
                  />
                ) : null}
                {displayBubbles.map((bubble) => {
                  if (!bubble.style) return null;
                  const isSelected = selectedBubbleId === bubble.id;
                  const unit = groupUnits.get(bubble.id);
                  // The word markers are the feedback when they can show,
                  // so the selection box draws only for the caption
                  // fallback (#608).
                  const boxed = isSelected && !showInBubble;
                  return (
                    <button
                      key={bubble.id}
                      type="button"
                      // The value picks the TV focus cue's shape (#962).
                      data-tv-bubble={
                        tvMode
                          ? bubble.type === "SPEECH"
                            ? "balloon"
                            : "box"
                          : undefined
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        handleBubbleClick(bubble);
                      }}
                      className={`absolute transition-all duration-300 ${
                        boxed
                          ? "z-10 border-4 border-cyan-400 shadow-[0_0_15px_rgba(34,211,238,0.5)]"
                          : isSelected
                            ? "z-10 border border-transparent"
                            : "z-[5] border border-transparent hover:border-white/30 hover:bg-white/5"
                      }`}
                      style={{
                        left: bubble.style.left,
                        top: bubble.style.top,
                        width: bubble.style.width,
                        height: bubble.style.height,
                      }}
                      aria-label={bubbleAccessibleName(
                        bubble,
                        unit
                          ? memberOwnText(unit, bubble)
                          : buildSpeechContent(
                              timestamps[bubble.id],
                              bubble.ocr_text,
                            ).cleanText,
                      )}
                    />
                  );
                })}
              </PanelViewFrame>
              {/* The TV runs one media decoder at a time: an <audio>
                  music track stalled the bubble voice mid-clip (#962), so
                  TV mode plays panel audio as Web Audio buffers (#965). */}
              <PanelAudio
                panel={activePanel}
                active={panelViewMode && panelAutoPlay}
                muted={!panelAutoPlay}
                newScene={activePanel?.isNewScene ?? false}
                sceneId={activePanel?.sceneId ?? null}
                volume={{
                  ambience: effectiveVolumes.ambience,
                  sfx: effectiveVolumes.sfx,
                  music: effectiveVolumes.music,
                }}
              />
            </div>
          </div>

          {!panelViewMode ? (
            <>
              <EdgePageNav
                side="left"
                onNavigate={navigatePrev}
                disabled={!prevPageLink}
              />
              <EdgePageNav
                side="right"
                onNavigate={navigateNext}
                disabled={!hasForwardTurn}
              />
            </>
          ) : null}
        </div>

        {inPanelView ? (
          <ControlBar
            pageNumber={progressPage}
            pageCount={pageCount}
            pageLabel={counterLabel}
            hidePageProgress
            overlay
            visible={chromeVisible}
            onFocusCapture={showChrome}
            reducedMotion={cameraOff}
            tv={tvMode}
          >
            <div className="flex min-h-0 w-full flex-1 flex-col justify-center gap-2 overflow-hidden">
              <PanelViewHud
                panelIndex={panelIndex}
                panelCount={panels.length}
                onClose={exitPanelView}
                onPrev={goPrevPanel}
                onNext={goNextPanel}
                hasNextPage={hasForwardTurn}
                hasPrevPage={!!prevPageLink}
                // Pause while any clip sounds, read-aloud's or not (#728).
                panelAutoPlay={panelAutoPlay || isPlaying}
                onTogglePanelAutoPlay={togglePanelAutoPlay}
                announceText={announceText}
                tv={tvMode}
              >
                {captionShown ? caption : undefined}
              </PanelViewHud>
            </div>
          </ControlBar>
        ) : (
          <ControlBar
            pageNumber={progressPage}
            pageCount={pageCount}
            pageLabel={counterLabel}
            tv={tvMode}
          >
            {captionShown ? (
              <div className="flex w-full items-center gap-2">
                <div className="min-w-0 flex-1">{caption}</div>
                {panels.length > 0 && (
                  <button
                    type="button"
                    onClick={() => enterPanelView()}
                    aria-label="Enter panel view"
                    title="Panel view"
                    className="flex h-11 shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/10 px-3 text-sm font-semibold text-neutral-200 transition-colors hover:bg-white/15 sm:px-4"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <rect x="3" y="3" width="8" height="8" rx="1" />
                      <rect x="14" y="3" width="7" height="8" rx="1" />
                      <rect x="3" y="14" width="18" height="7" rx="1" />
                    </svg>
                    <span className="hidden sm:inline">Panels</span>
                  </button>
                )}
              </div>
            ) : undefined}
          </ControlBar>
        )}

        {showFloatingPlay && (
          <button
            type="button"
            onClick={
              pageBeingRead ? handleFloatingPause : handleFloatingResumeOrPlay
            }
            aria-label={pageBeingRead ? "Pause" : "Read this page to me"}
            data-tv-bar={tvMode ? "bottom" : undefined}
            data-tv-play={tvMode ? "" : undefined}
            className="absolute left-1/2 z-50 flex h-16 w-16 -translate-x-1/2 items-center justify-center rounded-full border border-white/10 bg-neutral-950/90 text-white backdrop-blur transition-colors hover:bg-neutral-900"
            style={{ bottom: "calc(env(safe-area-inset-bottom, 0px) + 20px)" }}
          >
            {pageBeingRead ? (
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="28"
                height="28"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <rect x="6" y="4" width="4" height="16" rx="1" />
                <rect x="14" y="4" width="4" height="16" rx="1" />
              </svg>
            ) : (
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="28"
                height="28"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden
              >
                <path d="M8 5.14v13.72L19 12 8 5.14z" />
              </svg>
            )}
          </button>
        )}

        <PageSheet
          bookId={bookId}
          issueId={issueId}
          currentPage={pageNumber}
          pageCount={pageCount}
          spreadStarts={spreadStarts}
          isOpen={isPageSheetOpen}
          onClose={() => setIsPageSheetOpen(false)}
        />

        <SettingsSheet
          isOpen={isSettingsOpen}
          onClose={() => setIsSettingsOpen(false)}
          autoPlayEnabled={autoPlayEnabled}
          onToggleAutoPlay={toggleAutoPlay}
          muteAll={muteAll}
          onToggleMuteAll={toggleMuteAll}
          voicesOnly={voicesOnly}
          onToggleVoicesOnly={toggleVoicesOnly}
          volumes={volumes}
          onSetLayerVolume={setLayerVolume}
          onToggleLayerMute={toggleLayerMute}
          onResetVolumes={resetVolumes}
          autoAdvancePage={autoAdvancePage}
          onToggleAutoAdvancePage={toggleAutoAdvancePage}
          playbackRate={playbackRate}
          onSetPlaybackRate={setPlaybackRate}
          motionIntensity={motionIntensity}
          onSetMotionIntensity={setMotionIntensity}
          wordHighlightMode={wordHighlightMode}
          onSetWordHighlightMode={setWordHighlightMode}
          captionBar={captionBar}
          onToggleCaptionBar={() => setCaptionBar(!captionBar)}
        />

        {!panelViewMode && scale > 1 && (
          <button
            type="button"
            onClick={() => {
              resetView();
              stopAll();
            }}
            className="absolute top-16 right-4 z-50 rounded-full bg-neutral-900/80 px-3 py-1 text-xs font-semibold text-neutral-200 shadow-lg backdrop-blur hover:bg-neutral-800"
          >
            Reset View
          </button>
        )}
      </div>

      {isOnboardingOpen ? (
        <OnboardingOverlay onDismiss={dismissOnboarding} />
      ) : null}

      {isEndScreenOpen && endOfIssue ? (
        <EndOfIssueScreen
          endOfIssue={endOfIssue}
          bookName={bookName}
          issueNumber={issueNumber}
          onBack={closeEndScreen}
        />
      ) : null}
    </>
  );
}
