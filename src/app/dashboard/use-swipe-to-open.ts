"use client";

import { useEffect, type RefObject } from "react";
import { startsAtEdge, swipeStep, type Point } from "@/lib/swipe";

/** Zonas donde mover el dedo de lado ya significa otra cosa. */
const OWN_GESTURE =
  "input, textarea, select, [contenteditable], canvas, video, iframe, [role=slider], .leaflet-container, .recharts-wrapper";
const WINDOWS = "dialog[open], [role=dialog], [role=alertdialog], [role=menu], [role=listbox]";

const isVisible = (el: Element) => el.getClientRects().length > 0 && !el.closest("[inert]");

/** Tablas y barras que se mueven de lado, y visores que manejan el dedo por su cuenta. */
function usesHorizontal(target: Element): boolean {
  if (target.closest(OWN_GESTURE)) return true;
  for (let el: Element | null = target; el && el !== document.body; el = el.parentElement) {
    const { overflowX, touchAction } = getComputedStyle(el);
    if (touchAction === "none") return true;
    if ((overflowX === "auto" || overflowX === "scroll") && el.scrollWidth > el.clientWidth + 1) return true;
  }
  return false;
}

/**
 * Abre el menú al deslizar un dedo de izquierda a derecha por la pantalla: equivale a tocar su botón.
 * Solo observa el toque, así que el desplazamiento de la página no cambia. Si el botón no se ve
 * (computadora) o hay una ventana abierta, no hace nada.
 */
export function useSwipeToOpen(button: RefObject<HTMLButtonElement | null>) {
  useEffect(() => {
    let start: (Point & { scroll: number }) | null = null;

    const onStart = (event: TouchEvent) => {
      start = null;
      const touch = event.touches[0];
      const target = event.target;
      if (event.touches.length !== 1 || !touch || !(target instanceof Element)) return;
      if (!button.current || !isVisible(button.current)) return;
      if (startsAtEdge(touch.clientX, window.innerWidth) || (window.visualViewport?.scale ?? 1) > 1.01) return;
      if (window.getSelection()?.isCollapsed === false) return;
      if ([...document.querySelectorAll(WINDOWS)].some(isVisible) || usesHorizontal(target)) return;
      start = { x: touch.clientX, y: touch.clientY, scroll: window.scrollY };
    };
    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!start || !touch) return;
      const scrolled = Math.abs(window.scrollY - start.scroll) > 2;
      const step = scrolled ? "cancel" : swipeStep(start, { x: touch.clientX, y: touch.clientY });
      if (step === "wait") return;
      start = null;
      if (step === "open") button.current?.click();
    };
    const onEnd = () => {
      start = null;
    };

    const options = { passive: true } as const;
    document.addEventListener("touchstart", onStart, options);
    document.addEventListener("touchmove", onMove, options);
    document.addEventListener("touchend", onEnd, options);
    document.addEventListener("touchcancel", onEnd, options);
    return () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", onEnd);
    };
  }, [button]);
}
