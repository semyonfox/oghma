"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import useMediaQuery from "@/lib/hooks/use-media-query";

interface DragEvent {
  target: EventTarget | null;
  touches: ArrayLike<{ identifier: number; clientX: number; clientY: number }>;
  timeStamp: number;
  cancelable: boolean;
  preventDefault: () => void;
}

/** only the handle and title bar can start a dismissal */
export default function useSwipeDismiss({
  open,
  onClose,
  direction = "down",
  breakpoint = 640,
}: {
  open: boolean;
  onClose: () => void;
  direction?: "down" | "left" | "right";
  breakpoint?: number;
}) {
  const reducedMotion =
    useMediaQuery("(prefers-reduced-motion: reduce)") === true;
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const [offset, setOffset] = useState(0);
  // a dismissed panel stays where the finger let go and fades from there.
  // resetting the drag on release made it jump back open before closing, and
  // an inline slide-out gets cut short when headless ui starts its leave
  // transition with transition: none
  const [leaving, setLeaving] = useState(false);
  // Parent updates, including streamed replies, must not reset an active drag.
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  // a reopened panel starts at rest before it paints
  useLayoutEffect(() => {
    if (!open) return;
    setOffset(0);
    setLeaving(false);
  }, [open]);

  useEffect(() => {
    if (!panel || !open) return;
    // a newly mounted popup may reuse this hook after its last dismissal
    setOffset(0);
    setLeaving(false);
    const horizontal = direction !== "down";
    const sign = direction === "left" ? -1 : 1;
    let gesture: {
      id: number;
      x: number;
      y: number;
      lastTime: number;
      lastDistance: number;
      velocity: number;
      claimed: boolean;
    } | null = null;
    let distance = 0;
    const reset = () => {
      gesture = null;
      distance = 0;
      setOffset(0);
      setLeaving(false);
    };
    const start = (event: DragEvent) => {
      reset();
      const target = event.target;
      if (
        window.innerWidth >= breakpoint ||
        event.touches.length !== 1 ||
        !(target instanceof Element) ||
        !target.closest("[data-sheet-drag]") ||
        panel.closest('[role="alertdialog"]') ||
        target.closest(
          'button, a, input, textarea, select, [contenteditable="true"], [role="slider"], [data-swipe-ignore]',
        ) ||
        window.getSelection()?.isCollapsed === false
      )
        return;
      const touch = event.touches[0];
      gesture = {
        id: touch.identifier,
        x: touch.clientX,
        y: touch.clientY,
        lastTime: event.timeStamp,
        lastDistance: 0,
        velocity: 0,
        claimed: false,
      };
    };
    const move = (event: DragEvent) => {
      if (!gesture) return;
      if (
        event.touches.length !== 1 ||
        window.getSelection()?.isCollapsed === false
      ) {
        reset();
        return;
      }
      const touch = event.touches[0];
      if (touch.identifier !== gesture.id) {
        reset();
        return;
      }
      const dx = touch.clientX - gesture.x;
      const dy = touch.clientY - gesture.y;
      const outward = (horizontal ? dx : dy) * sign;
      const across = horizontal ? dy : dx;
      if (!gesture.claimed) {
        if (Math.max(Math.abs(outward), Math.abs(across)) < 8) return;
        if (outward <= 0 || outward < Math.abs(across) * 1.25) {
          reset();
          return;
        }
        if (!event.cancelable) {
          reset();
          return;
        }
        gesture.claimed = true;
      }
      if (!event.cancelable) {
        reset();
        return;
      }
      event.preventDefault();
      distance = Math.max(0, outward);
      const elapsed = event.timeStamp - gesture.lastTime;
      if (elapsed > 0)
        gesture.velocity = (distance - gesture.lastDistance) / elapsed;
      gesture.lastTime = event.timeStamp;
      gesture.lastDistance = distance;
      setOffset(distance * sign);
    };
    const end = (event: DragEvent) => {
      if (!gesture) return;
      const flick =
        distance >= 24 &&
        gesture.velocity >= 0.5 &&
        event.timeStamp - gesture.lastTime < 100;
      const dismiss = gesture.claimed && (distance >= 64 || flick);
      // Avoid a synthetic click on an action underneath the departing panel.
      if (gesture.claimed && event.cancelable) event.preventDefault();
      if (!dismiss) {
        reset();
        return;
      }
      window.getSelection()?.removeAllRanges();
      gesture = null;
      distance = 0;
      setLeaving(true);
      closeRef.current();
    };
    // mouse and pen use the same boundary as touch, including in browser tests
    const pointerTouch = (event: PointerEvent, ending = false) => ({
      target: event.target,
      touches: ending
        ? []
        : [
            {
              identifier: event.pointerId,
              clientX: event.clientX,
              clientY: event.clientY,
            },
          ],
      timeStamp: event.timeStamp,
      cancelable: event.cancelable,
      preventDefault: () => event.preventDefault(),
    });
    const pointerStart = (event: PointerEvent) => {
      if (
        event.pointerType === "touch" ||
        event.button !== 0 ||
        !event.isPrimary
      )
        return;
      start(pointerTouch(event));
      if (gesture && event.target instanceof Element)
        event.target.setPointerCapture(event.pointerId);
    };
    const pointerMove = (event: PointerEvent) => {
      if (event.pointerType !== "touch") move(pointerTouch(event));
    };
    const pointerEnd = (event: PointerEvent) => {
      if (event.pointerType !== "touch") end(pointerTouch(event, true));
    };
    panel.addEventListener("pointerdown", pointerStart);
    panel.addEventListener("pointermove", pointerMove);
    panel.addEventListener("pointerup", pointerEnd);
    panel.addEventListener("pointercancel", reset);
    // touch releases capture before touchend, which owns touch dismissal
    const lostCapture = (event: PointerEvent) => {
      if (event.pointerType !== "touch" && gesture) reset();
    };
    panel.addEventListener("lostpointercapture", lostCapture);
    panel.addEventListener("touchstart", start, { passive: true });
    // React's delegated touch handlers are passive in Android WebView.
    // This local listener cancels only a drag we have positively identified.
    panel.addEventListener("touchmove", move, { passive: false });
    panel.addEventListener("touchend", end, { passive: false });
    panel.addEventListener("touchcancel", reset);
    return () => {
      panel.removeEventListener("pointerdown", pointerStart);
      panel.removeEventListener("pointermove", pointerMove);
      panel.removeEventListener("pointerup", pointerEnd);
      panel.removeEventListener("pointercancel", reset);
      panel.removeEventListener("lostpointercapture", lostCapture);
      panel.removeEventListener("touchstart", start);
      panel.removeEventListener("touchmove", move);
      panel.removeEventListener("touchend", end);
      panel.removeEventListener("touchcancel", reset);
    };
  }, [panel, open, direction, breakpoint]);

  // a parent that refuses the close (say mid-save) gets its panel back at rest
  const style: CSSProperties | undefined =
    offset && !(leaving && open)
      ? {
          transform:
            direction === "down"
              ? `translateY(${offset}px)`
              : `translateX(${offset}px)`,
          // only a live drag skips the transition, a closing panel still fades
          ...(open && !leaving ? { transitionDuration: "0ms" } : {}),
        }
      : {
          transition: reducedMotion
            ? "none"
            : "transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1.1), translate 200ms ease-out, opacity 150ms ease-out",
        };
  return { ref: setPanel, style };
}
